import { useChatStore } from "../store/chat";
import { isAbortError } from "../providers/abort";
import { createDeltaBatcher } from "./deltaBatcher";
import { describeProviderError } from "./helpers";
import { resolveEffortConfig, effortToMaxTokensSmart, isEffortLevel } from "./effort";
import { resolveMaxTokens } from "../providers/paramPolicy";
import { responseIssue } from "../providers/base";
import { getContextWindow } from "./contextWindows";
import {
  attachedNotesSection,
  buildChatSystemPrompt,
  storeMessagesToProvider,
} from "../agent/conversation";
import type {
  MessageAttachment,
  NoteAttachment,
  ProviderMessage,
} from "../providers/base";
import { fetchVaultContext } from "./vaultLookup";
import { loadAgentMd } from "./agentMd";
import {
  reportMissingCredential,
  runAgentTurn,
  type EngineCtx,
} from "./agentTurn";

export { reportMissingCredential, type EngineCtx };

export async function streamReply(
  ctx: EngineCtx,
  userText: string,
  userAttachments?: MessageAttachment[]
): Promise<void> {
  const webEnabled = ctx.plugin.settings.agentWeb !== false;
  const askEnabled = ctx.plugin.settings.agentAskUser !== false;
  if ((webEnabled || askEnabled) && ctx.activeProvider.supportsTools) {
    await runAgentTurn(
      { ...ctx, agentApproveAllRef: { current: false } },
      userText,
      userAttachments,
      { chatOnly: true }
    );
    return;
  }
  const {
    plugin,
    t,
    chatId,
    persona,
    instructions,
    abortRef,
    activeProviderId,
    activeProvider,
    activeModel,
    apiKeyFor,
    effort,
    useVault,
    resolveStyleInstruction,
  } = ctx;
  const addMessage = (
    msg: Parameters<ReturnType<typeof useChatStore.getState>["addMessage"]>[0]
  ) => useChatStore.getState().addMessage(msg, chatId);
  const appendToMessage = (id: string, text: string) =>
    useChatStore.getState().appendToMessage(id, text, chatId);
  const updateActivity = (
    id: string,
    patch: Parameters<ReturnType<typeof useChatStore.getState>["updateActivity"]>[1],
    contentPatch?: string
  ) => useChatStore.getState().updateActivity(id, patch, contentPatch, chatId);
  const setStreamingMessageId = (id: string | null) =>
    useChatStore.getState().setStreamingMessageId(id, chatId);
  const addUsage = (input: number, output: number) =>
    useChatStore.getState().addUsage(input, output, chatId);
  const startStreamTimer = () => useChatStore.getState().startStreamTimer(chatId);
  const tickStreamTokens = (chunk: string) =>
    useChatStore.getState().tickStreamTokens(chunk, chatId);
  const endStreamTimer = () => useChatStore.getState().endStreamTimer(chatId);

  if (reportMissingCredential(ctx)) return;

  const effortCfg = resolveEffortConfig(effort, plugin.settings.effortConfigs);

  const vaultContextBlock = useVault
    ? await fetchVaultContext({
        plugin,
        t,
        effort,
        query: userText,
        addMessage,
        updateActivity,
      })
    : "";

  const commentId = addMessage({
    type: "ai-comment",
    content: "",
    activity: {
      phase: "pending",
      iconPending: "sparkles",
      iconDone: "check",
      pendingText: t.ai.thinking,
      doneText: t.ai.thinking,
    },
  });
  useChatStore.getState().startTurn(chatId);

  const controller = new AbortController();
  abortRef.current = controller;

  let responseId: string | null = null;
  let thoughtId: string | null = null;
  const thoughtBatch = createDeltaBatcher((text) => {
    if (thoughtId) useChatStore.getState().appendThought(thoughtId, text, chatId);
  });
  const contentBatch = createDeltaBatcher((text) => {
    if (responseId) appendToMessage(responseId, text);
  });

  try {

    let noteContextBlock = "";
    if (userAttachments) {
      const noteAtts = userAttachments.filter(
        (a): a is NoteAttachment => a.type === "note"
      );

      noteContextBlock = attachedNotesSection(noteAtts);
    }
    const agentMdBlock = await loadAgentMd(
      plugin.app,
      plugin.settings.agentInstructionsPath
    );
    const fullSystem = buildChatSystemPrompt({
      persona,
      base: t.systemPrompt.base,
      vaultSuffix: t.systemPrompt.vaultQaSuffix,
      vaultBlock: vaultContextBlock,
      noteBlock: noteContextBlock,
      instructions,
      styleInstruction: resolveStyleInstruction(),
      agentMd: agentMdBlock,
    });
    const history: ProviderMessage[] = [
      { role: "system", content: fullSystem },
      ...storeMessagesToProvider(
        useChatStore.getState().getChatMessages(chatId),
        userAttachments
      ),
    ];

    const apiKey = apiKeyFor(activeProviderId);
    const maxTokens = effortToMaxTokensSmart(
      effort,
      getContextWindow(activeModel),
      plugin.settings.effortConfigs
    );
    let lastOutputTokens = 0;

    startStreamTimer();
    const response = await activeProvider.streamChat(
      {
        model: activeModel,
        messages: history,
        maxTokens,
        temperature: effortCfg.temperature,
        effort: isEffortLevel(effort) ? effort : undefined,
        onRecovery: () => addMessage({ type: "ai-comment", content: t.ai.recovering }),
      },
      apiKey,
      (token) => {
        if (responseId === null) {
          thoughtBatch.flush();
          updateActivity(commentId, { phase: "done" });
          responseId = addMessage({ type: "ai-response", content: token });
          setStreamingMessageId(responseId);
        } else {
          contentBatch.push(token);
        }
        tickStreamTokens(token);
      },
      (usage) => {
        lastOutputTokens = usage.output;
        addUsage(usage.input, usage.output);
      },
      controller.signal,
      (reasoningDelta) => {
        if (responseId !== null) {
          useChatStore.getState().appendReasoning(responseId, reasoningDelta, chatId);
          return;
        }
        if (thoughtId === null) {
          thoughtId = addMessage({ type: "ai-comment", content: "", thought: "" });
        }
        thoughtBatch.push(reasoningDelta);
      }
    ).catch((err: unknown) => {
      thoughtBatch.flush();
      contentBatch.flush();
      throw err;
    });
    thoughtBatch.flush();
    contentBatch.flush();
    if (thoughtId === null && responseId === null && response.reasoning) {
      thoughtId = addMessage({
        type: "ai-comment",
        content: "",
        thought: response.reasoning,
      });
    }
    endStreamTimer();
    const issue = responseIssue(response);
    if (issue) {
      updateActivity(commentId, { phase: "failed", iconFailed: "x-circle", failedText: t.ai.failed });
      const errorId = addMessage({
        type: "ai-response",
        content: `${t.ai.errorPrefix} ${t.ai[issue]}`,
        isError: true,
      });
      if (response.finishReason === "length" || response.streamCompleted === false) {
        useChatStore.getState().setTruncated(responseId ?? errorId, true, chatId);
      }
      return;
    }
    if (responseId === null && response.content.trim()) {
      updateActivity(commentId, { phase: "done" });
      responseId = addMessage({ type: "ai-response", content: response.content });
    }

    const sentMaxTokens = resolveMaxTokens(
      activeProviderId,
      activeModel,
      maxTokens,
      isEffortLevel(effort) ? effort : undefined
    );
    if (
      responseId !== null &&
      response.finishReason === undefined &&
      lastOutputTokens > 0 &&
      lastOutputTokens >= sentMaxTokens * 0.95
    ) {
      useChatStore.getState().setTruncated(responseId, true, chatId);
    }

  } catch (err) {
    if (isAbortError(err)) {
      if (responseId === null) {
        updateActivity(commentId, {
          phase: "failed",
          iconFailed: "circle-stop",
          failedText: t.ai.interrupted,
        });
      } else {

        useChatStore.getState().setTruncated(responseId, true, chatId);
      }
    } else {
      if (responseId === null) {
        updateActivity(commentId, {
          phase: "failed",
          iconFailed: "x-circle",
          failedText: t.ai.failed,
        });
      }
      const { message, code } = describeProviderError(
        err,
        t,
        activeProvider.name
      );
      addMessage({
        type: "ai-response",
        content: `${t.ai.errorPrefix} ${message}`,
        isError: true,
        errorCode: code,
      });
    }
  } finally {
    setStreamingMessageId(null);
    useChatStore.getState().endTurn(chatId);
    abortRef.current = null;
  }
}
