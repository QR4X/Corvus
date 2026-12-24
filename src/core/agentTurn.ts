import { useChatStore } from "../store/chat";
import { isAbortError } from "../providers/abort";
import { createDeltaBatcher } from "./deltaBatcher";
import {
  missingCredentialError,
  describeProviderError,
  agentActivitySpec,
  summarizeToolResult,
} from "./helpers";
import type { getProvider } from "../providers";
import type { Translations } from "../i18n/en-us";
import type CorvusPlugin from "../main";
import { resolveEffortConfig, effortToMaxTokensSmart, isEffortLevel } from "./effort";
import { getContextWindow } from "./contextWindows";
import {
  attachedNotesSection,
  buildAgentSystemPrompt,
  buildChatSystemPrompt,
  storeMessagesToProvider,
} from "../agent/conversation";
import { decideToolGate } from "../agent/permissions";
import { snapshotBefore, deleteGoesToTrash, buildUndo, registerUndo } from "../agent/undo";
import { ConfirmationModal } from "../agent/ConfirmationModal";
import { TOOL_REGISTRY, isTransientError, lockPathsForArgs, withPathLock } from "../agent/tools";
import { getConfigDir } from "../agent/configAccess";
import {
  TOOL_DEFINITIONS,
  formatAskResult,
  getToolDefinition,
  parseAskQuestions,
} from "../agent/toolSchemas";
import { requestUserAnswers } from "./askBridge";
import { notifyUser } from "./notifications";
import { tr } from "../i18n/tr";
import {
  makeCallSignature,
  isLooping,
  trimSignatures,
} from "../agent/loopDetection";
import type { MessageAttachment, NoteAttachment, ProviderMessage } from "../providers/base";
import { responseIssue } from "../providers/base";
import type { AIToolStep, PermissionLevel } from "../agent/types";
import { loadAgentMd } from "./agentMd";
import { fetchVaultContext } from "./vaultLookup";

interface AbortRef {
  current: AbortController | null;
}

export interface EngineCtx {
  plugin: CorvusPlugin;
  t: Translations;
  chatId: string;
  persona: string;
  instructions: string;
  abortRef: AbortRef;
  activeProviderId: string;
  activeProvider: ReturnType<typeof getProvider>;
  activeModel: string;

  useVault: boolean;
  apiKeyFor: (providerId: string) => string;
  effort: string;

  resolveStyleInstruction: () => string;
}

export function reportMissingCredential(ctx: EngineCtx): boolean {
  const { t, chatId, activeProviderId, activeProvider, apiKeyFor } = ctx;
  const missing = missingCredentialError(activeProviderId, apiKeyFor(activeProviderId), t, activeProvider.name);
  if (!missing) return false;
  useChatStore.getState().addMessage(
    {
      type: "ai-response",
      content: `${t.ai.errorPrefix} ${missing}`,
      isError: true,
      errorCode: "no-key",
    },
    chatId
  );
  return true;
}

export interface AgentCtx extends EngineCtx {

  agentApproveAllRef: { current: boolean };
}

const UNAVAILABLE_TOOLS = new Set(["generate_image"]);
let confirmChain: Promise<void> = Promise.resolve();

function serializeConfirmation<T>(fn: () => Promise<T>): Promise<T> {
  const run = confirmChain.then(fn, fn);
  confirmChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function runAgentTurn(
  ctx: AgentCtx,
  userText: string,
  userAttachments?: MessageAttachment[],
  options?: { webOnly?: boolean; chatOnly?: boolean }
): Promise<void> {
  const {
    plugin,
    t,
    chatId,
    persona,
    instructions,
    abortRef,
    agentApproveAllRef,
    activeProviderId,
    activeProvider,
    activeModel,
    apiKeyFor,
    effort,
    useVault,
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
  const setAgentSteps = (id: string, steps: AIToolStep[]) =>
    useChatStore.getState().setAgentSteps(id, steps, chatId);
  const addUsage = (input: number, output: number) =>
    useChatStore.getState().addUsage(input, output, chatId);
  const startStreamTimer = () => useChatStore.getState().startStreamTimer(chatId);
  const tickStreamTokens = (chunk: string) =>
    useChatStore.getState().tickStreamTokens(chunk, chatId);
  const endStreamTimer = () => useChatStore.getState().endStreamTimer(chatId);

  if (reportMissingCredential(ctx)) return;

  if (!activeProvider.supportsTools) {
    addMessage({
      type: "ai-response",
      content: `${t.ai.errorPrefix} ${t.agent.needsOpenAI}`,
    });
    return;
  }

  const chatOnly = options?.chatOnly === true || options?.webOnly === true;
  const thinkingText = chatOnly ? t.ai.thinking : t.agent.thinking;
  useChatStore.getState().startTurn(chatId);
  const commentId = addMessage({
    type: "ai-comment",
    content: "",
    activity: {
      phase: "pending",
      iconPending: "sparkles",
      iconDone: "check",
      pendingText: thinkingText,
      doneText: thinkingText,
    },
  });

  const permissionLevel: PermissionLevel = (plugin.settings
    .agentPermissionLevel || "ask") as PermissionLevel;

  const diffApproval = plugin.settings.agentDiffApproval !== false;
  agentApproveAllRef.current = false;

  let webApprovedThisTurn = false;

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

  const webEnabled = plugin.settings.agentWeb !== false;
  const askEnabled = plugin.settings.agentAskUser !== false;
  const obsidianConfigEnabled = plugin.settings.agentReadObsidianConfig === true;
  const obsidianConfigDir = obsidianConfigEnabled ? getConfigDir(plugin.app) : null;
  const tavily = (plugin.settings.tavilyApiKey ?? "").trim();
  const isToolUnavailable = (toolName: string) => {
    if (UNAVAILABLE_TOOLS.has(toolName)) return true;
    const def = getToolDefinition(toolName);
    if (toolName === "ask_user" && !askEnabled) return true;
    if (chatOnly && !def?.network && !def?.interactive) return true;
    if ((toolName === "web_search" || toolName === "web_fetch") && !webEnabled) return true;
    if (toolName === "web_search" && !tavily) return true;
    return false;
  };

  const tools = TOOL_DEFINITIONS.filter((td) => !isToolUnavailable(td.name)).map((td) => ({
    name: td.name,
    description: td.description,
    parameters: td.parameters,
  }));
  const hasWebTools = tools.some((td) => td.name === "web_search" || td.name === "web_fetch");
  const hasAskTool = tools.some((td) => td.name === "ask_user");

  const agentMdBlock = await loadAgentMd(
    plugin.app,
    plugin.settings.agentInstructionsPath
  );

  let systemContent: string;
  if (chatOnly) {
    let noteContextBlock = "";
    if (userAttachments) {
      const noteAtts = userAttachments.filter(
        (a): a is NoteAttachment => a.type === "note"
      );
      noteContextBlock = attachedNotesSection(noteAtts);
    }
    systemContent =
      buildChatSystemPrompt({
        persona,
        base: t.systemPrompt.base,
        vaultSuffix: t.systemPrompt.vaultQaSuffix,
        vaultBlock: vaultContextBlock,
        noteBlock: noteContextBlock,
        instructions,
        styleInstruction: ctx.resolveStyleInstruction(),
        agentMd: agentMdBlock,
      }) +
      (hasWebTools ? t.agent.webPrompt : "") +
      (hasAskTool ? t.agent.askPrompt : "");
  } else {
    systemContent = buildAgentSystemPrompt(
      persona,
      t.agent.systemPrompt +
        (hasWebTools ? t.agent.webPrompt : "") +
        (hasAskTool ? t.agent.askPrompt : "") +
        (obsidianConfigDir ? t.agent.obsidianConfigPrompt(obsidianConfigDir) : ""),
      { suffix: t.systemPrompt.vaultQaSuffix, block: vaultContextBlock },
      instructions,
      agentMdBlock
    );
  }

  const history: ProviderMessage[] = [
    {
      role: "system",
      content: systemContent,
    },

    ...storeMessagesToProvider(
      useChatStore.getState().getChatMessages(chatId),
      userAttachments,
      true
    ),
  ];

  const apiKey = apiKeyFor(activeProviderId);

  const loopWindow = effortCfg.loopDetectionWindow;
  const recentCallSignatures: string[] = [];
  let loopNudges = 0;
  const MAX_LOOP_NUDGES = 3;

  const runSteps: AIToolStep[] = [];

  let firstTurn = true;
  let round = 0;
  const controller = new AbortController();
  abortRef.current = controller;
  let responseId: string | null = null;

  try {
    while (true) {

      if (controller.signal.aborted) {
        throw new DOMException("Interrupted", "AbortError");
      }

      if (round++ > 0) {
        const steer = useChatStore.getState().drainQueued(chatId);
        if (steer.length > 0) {
          const text = steer.join("\n\n");
          history.push({ role: "user", content: text });
          addMessage({ type: "ai-comment", content: "", steer: text });
        }
      }

      responseId = null;
      let thoughtId: string | null = null;
      const thoughtBatch = createDeltaBatcher((text) => {
        if (thoughtId) useChatStore.getState().appendThought(thoughtId, text, chatId);
      });
      const contentBatch = createDeltaBatcher((text) => {
        if (responseId) appendToMessage(responseId, text);
      });
      const flushStreams = () => {
        thoughtBatch.flush();
        contentBatch.flush();
      };
      const onToken = (token: string) => {
        if (responseId === null) {
          thoughtBatch.flush();
          if (firstTurn) {
            updateActivity(commentId, { phase: "done" });
            firstTurn = false;
          }
          responseId = addMessage({ type: "ai-response", content: token });
          setStreamingMessageId(responseId);
        } else {
          contentBatch.push(token);
        }
        tickStreamTokens(token);
      };

      startStreamTimer();
      const response = await activeProvider.streamChat(
        {
          model: activeModel,
          messages: history,
          maxTokens: effortToMaxTokensSmart(
            effort,
            getContextWindow(activeModel),
            plugin.settings.effortConfigs
          ),
          temperature: effortCfg.temperature,
          effort: isEffortLevel(effort) ? effort : undefined,
          tools,
          onRecovery: () => {
            addMessage({
              type: "ai-comment",
              content: t.ai.recovering,
            });
          },
        },
        apiKey,
        onToken,
        (usage) => addUsage(usage.input, usage.output),
        controller.signal,
        (delta) => {
          if (responseId !== null) {
            useChatStore.getState().appendReasoning(responseId, delta, chatId);
            return;
          }
          if (thoughtId === null) {
            thoughtId = addMessage({ type: "ai-comment", content: "", thought: "" });
          }
          thoughtBatch.push(delta);
        }
      ).catch((err: unknown) => {
        flushStreams();
        throw err;
      });
      flushStreams();
      if (thoughtId === null && responseId === null && response.reasoning) {
        thoughtId = addMessage({
          type: "ai-comment",
          content: "",
          thought: response.reasoning,
        });
      }
      endStreamTimer();
      setStreamingMessageId(null);

      const issue = responseIssue(response);
      if (issue) {
        if (firstTurn) {
          updateActivity(commentId, { phase: "failed", iconFailed: "x-circle", failedText: t.ai.failed });
          firstTurn = false;
        }
        const errorId = addMessage({
          type: "ai-response",
          content: `${t.ai.errorPrefix} ${t.ai[issue]}`,
          isError: true,
        });
        if (response.finishReason === "length" || response.streamCompleted === false) {
          useChatStore.getState().setTruncated(responseId ?? errorId, true, chatId);
        }
        if (runSteps.length) setAgentSteps(errorId, runSteps);
        return;
      }

      if (!response.toolCalls || response.toolCalls.length === 0) {
        if (responseId === null) {
          if (firstTurn) {
            updateActivity(commentId, { phase: "done" });
            firstTurn = false;
          }
          responseId = addMessage({
            type: "ai-response",
            content: response.content,
          });
        }
        if (runSteps.length > 0 && responseId) {
          setAgentSteps(responseId, runSteps);
        }
        return;
      }

      if (firstTurn) {
        updateActivity(commentId, { phase: "done" });
        firstTurn = false;
      }
      history.push({
        role: "assistant",
        content: response.content ?? "",
        toolCalls: response.toolCalls,
      });

      let loopDetected = false;
      if (loopWindow > 0) {
        for (const call of response.toolCalls) {
          recentCallSignatures.push(
            makeCallSignature(call.name, call.arguments)
          );
        }
        trimSignatures(recentCallSignatures, loopWindow * 4);
        loopDetected = isLooping(recentCallSignatures, loopWindow);
      }

      type CallResult = {
        callId: string;
        content: string;
        activityId: string;
        spec: ReturnType<typeof agentActivitySpec>;
        meta: string;
        ok: boolean;
      };

      const preparedCalls: Array<{
        call: (typeof response.toolCalls)[number];
        def: ReturnType<typeof getToolDefinition>;
        approved: boolean;
        activityId: string;
        spec: ReturnType<typeof agentActivitySpec>;
      }> = [];
      for (const call of response.toolCalls) {
        if (isToolUnavailable(call.name)) {
          const resultText = chatOnly
            ? `Tool "${call.name}" is not available in chat mode. Do NOT retry — tell the user.`
            : `Tool "${call.name}" is not available in this build. Do NOT retry — tell the user.`;
          addMessage({
            type: "ai-comment",
            content: "",
            activity: {
              phase: "failed",
              iconPending: "wrench",
              iconFailed: "alert-triangle",
              pendingText: t.agent.unknownTool(call.name),
              failedText: t.agent.unknownTool(call.name),
            },
          });
          history.push({ role: "tool", toolCallId: call.id, content: resultText });
          runSteps.push({
            id: call.id,
            name: call.name,
            arguments: call.arguments,
            result: resultText,
            ok: false,
          });
          continue;
        }
        const def = getToolDefinition(call.name);
        if (!def) {
          addMessage({
            type: "ai-comment",
            content: "",
            activity: {
              phase: "failed",
              iconPending: "wrench",
              iconFailed: "alert-triangle",
              pendingText: t.agent.unknownTool(call.name),
              failedText: t.agent.unknownTool(call.name),
            },
          });
          history.push({
            role: "tool",
            toolCallId: call.id,
            content: `Tool "${call.name}" does not exist. Use one of the available tools.`,
          });
          continue;
        }

        const gate = decideToolGate(def, permissionLevel, {
          approveAll: agentApproveAllRef.current,
          approveAllWeb: webApprovedThisTurn,
          deleteGoesToTrash: deleteGoesToTrash(plugin.app),
        });
        let approved = gate === "auto";
        if (gate === "confirm") {
          const res = await serializeConfirmation(async () => {
            if (controller.signal.aborted) {
              return { approved: false, approveAll: false };
            }
            const modal = new ConfirmationModal(plugin.app, {
              toolCall: call,
              definition: def,
              showDiff: diffApproval,
              strings: t.agent,
            });
            useChatStore.getState().setWaitingChat(chatId, true);
            const approvalNotice = notifyUser(plugin, {
              kind: "approval",
              chatId,
              title: tr("Needs approval"),
              detail: call.name,
            });
            try {
              return await modal.openAndWait();
            } finally {
              approvalNotice.dismiss();
              useChatStore.getState().setWaitingChat(chatId, false);
            }
          });
          approved = res.approved;
          if (res.approveAll) {
            if (def.network) webApprovedThisTurn = true;
            else agentApproveAllRef.current = true;
          }
        }

        if (!approved) {
          addMessage({
            type: "ai-comment",
            content: "",
            activity: {
              phase: "failed",
              iconPending: "shield",
              iconFailed: "ban",
              pendingText: t.agent.deniedTool(call.name),
              failedText: t.agent.deniedTool(call.name),
            },
          });
          history.push({
            role: "tool",
            toolCallId: call.id,
            content:
              "User denied this action. Do NOT repeat this same call — consider another approach or ask the user.",
          });
          continue;
        }

        const spec = agentActivitySpec(call.name, call.arguments);
        const activityId = addMessage({
          type: "ai-comment",
          content: "",
          activity: {
            phase: "pending",
            toolName: call.name,
            toolArguments: call.arguments,
            iconPending: spec.iconPending,
            iconDone: spec.iconDone,
            pendingText: spec.pendingText,
            doneText: spec.doneText,
          },
        });
        preparedCalls.push({ call, def, approved, activityId, spec });
      }

      const execCall = async (
        prep: (typeof preparedCalls)[number]
      ): Promise<CallResult> => {
        const { call, activityId, spec } = prep;
        if (controller.signal.aborted) {
          updateActivity(activityId, {
            phase: "failed",
            iconFailed: "circle-stop",
            failedText: t.ai.interrupted,
          });
          return {
            callId: call.id,
            content: "Interrupted by the user — this call did NOT run.",
            activityId,
            spec,
            meta: "",
            ok: false,
          };
        }
        if (call.name === "ask_user") {
          try {
            const questions = parseAskQuestions(call.arguments);
            const askNotice = notifyUser(plugin, {
              kind: "question",
              chatId,
              title: tr("Needs answer"),
              detail: questions[0]?.question,
            });
            let askRes;
            try {
              askRes = await requestUserAnswers(chatId, questions, controller.signal);
            } finally {
              askNotice.dismiss();
            }
            const formatted = formatAskResult(askRes);
            if (askRes.status === "answered") {
              updateActivity(activityId, { phase: "done", detail: formatted });
              return {
                callId: call.id,
                content: formatted,
                activityId,
                spec,
                meta: "",
                ok: true,
              };
            }
            updateActivity(activityId, {
              phase: "failed",
              iconFailed: askRes.reason === "aborted" ? "circle-stop" : "skip-forward",
              failedText: askRes.reason === "aborted" ? t.ai.interrupted : spec.failedText,
            });
            return {
              callId: call.id,
              content: formatted,
              activityId,
              spec,
              meta: "",
              ok: false,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : t.ai.unknownError;
            updateActivity(activityId, { phase: "failed", iconFailed: "x-circle", failedText: spec.failedText }, msg);
            return {
              callId: call.id,
              content: `ERROR: ${msg}. Do NOT repeat this same call. Fix args or ask in text.`,
              activityId,
              spec,
              meta: "",
              ok: false,
            };
          }
        }
        const executor = TOOL_REGISTRY[call.name];
        const lockPaths = prep.def?.destructive ? lockPathsForArgs(call.arguments) : [];

        return withPathLock(lockPaths, async () => {
          let snapshot: Awaited<ReturnType<typeof snapshotBefore>> = null;
          if (prep.def?.destructive) {
            try {
              snapshot = await snapshotBefore(plugin.app, call.name, call.arguments);
            } catch (err) {
              console.warn("[corvus] no copy for Undo:", err);
            }
          }
          const maxAttempts = 1 + Math.max(0, effortCfg.toolRetryOnError);
          let lastErr: unknown = null;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              const result = await executor(
                {
                  app: plugin.app,
                  vectorIndex: plugin.rag.index,
                  appDataPaths: [plugin.settings.chatsPath, plugin.settings.ragIndexPath],
                  allowObsidianConfig: obsidianConfigEnabled,
                  embed: plugin.settings,
                  web: { tavilyApiKey: tavily },
                },
                call.arguments
              );
              const meta = summarizeToolResult(call.name, result);
              const detail =
                result && result.length > 800
                  ? result.slice(0, 800).trimEnd() + "\n…"
                  : result || undefined;
              updateActivity(activityId, { phase: "done", detail }, meta);
              if (snapshot) {
                try {
                  const undoAction = await buildUndo(plugin.app, snapshot);
                  if (undoAction) {
                    registerUndo(activityId, undoAction);
                    updateActivity(activityId, { undoId: activityId });
                  }
                } catch (err) {
                  console.warn("[corvus] Undo not recorded:", err);
                }
              }
              return {
                callId: call.id,
                content: result,
                activityId,
                spec,
                meta,
                ok: true,
              };
            } catch (err) {
              lastErr = err;
              const msg = err instanceof Error ? err.message : "";
              if (controller.signal.aborted || !isTransientError(msg) || attempt === maxAttempts) break;
            }
          }
          const msg =
            lastErr instanceof Error ? lastErr.message : t.ai.unknownError;
          updateActivity(
            activityId,
            {
              phase: "failed",
              iconFailed: "x-circle",
              failedText: spec.failedText,
            },
            msg
          );
          return {
            callId: call.id,
            content: `ERROR: ${msg}. Do NOT repeat this same call — fix path/args or try another approach.`,
            activityId,
            spec,
            meta: "",
            ok: false,
          };
        });
      };

      const indexed = preparedCalls.map((prep, idx) => ({ prep, idx }));
      const standardItems = indexed.filter((item) => !item.prep.def?.interactive);
      const interactiveItems = indexed.filter((item) => item.prep.def?.interactive === true);
      const results = new Array<CallResult>(preparedCalls.length);

      if (effortCfg.parallelToolCalls && standardItems.length > 1) {
        const groups = new Map<string, typeof standardItems>();
        for (const item of standardItems) {
          const a = item.prep.call.arguments;
          const writeKey = [a.path, a.from, a.to]
            .filter((v) => typeof v === "string" && v)
            .map((v) => String(v).replace(/^\/+|\/+$/g, ""))
            .join("→");
          const key = writeKey || `__solo_${item.idx}`;
          const bucket = groups.get(key);
          if (bucket) bucket.push(item);
          else groups.set(key, [item]);
        }
        await Promise.all(
          [...groups.values()].map(async (bucket) => {
            for (const { prep, idx } of bucket) {
              results[idx] = await execCall(prep);
            }
          })
        );
      } else {
        for (const { prep, idx } of standardItems) {
          results[idx] = await execCall(prep);
        }
      }
      for (const { prep, idx } of interactiveItems) {
        results[idx] = await execCall(prep);
      }
      for (const r of results) {
        history.push({
          role: "tool",
          toolCallId: r.callId,
          content: r.content,
        });
        const call = response.toolCalls.find((c) => c.id === r.callId);
        if (call) {
          runSteps.push({
            id: r.callId,
            name: call.name,
            arguments: call.arguments,
            result: r.content.slice(0, 1200),
            ok: r.ok,
          });
        }
      }

      if (controller.signal.aborted) {
        throw new DOMException("Interrupted", "AbortError");
      }

      if (loopDetected) {
        loopNudges++;
        if (loopNudges >= MAX_LOOP_NUDGES) {
          const loopId = addMessage({
            type: "ai-response",
            content: t.agent.loopAborted,
          });
          if (runSteps.length > 0) setAgentSteps(loopId, runSteps);
          return;
        }
        history.push({
          role: "user",
          content:
            "⚠️ You repeated the exact same tool call several times. " +
            "This means your current approach is not working. " +
            "STOP repeating, RECONSIDER your strategy (maybe you need " +
            (chatOnly
              ? "additional information — try a different query or URL) "
              : "additional information — try vault_list/vault_read on another path) ") +
            "OR ask the user to clarify. Do not repeat the same call.",
        });
        addMessage({
          type: "ai-comment",
          content: "",
          activity: {
            phase: "failed",
            iconPending: "rotate-cw",
            iconFailed: "alert-triangle",
            pendingText: t.agent.loopDetectedPending,
            failedText: t.agent.loopDetectedDone,
          },
        });
        recentCallSignatures.length = 0;
      }
    }
  } catch (err) {
    if (firstTurn) {
      if (isAbortError(err)) {
        updateActivity(commentId, {
          phase: "failed",
          iconFailed: "circle-stop",
          failedText: t.ai.interrupted,
        });
      } else {
        updateActivity(commentId, {
          phase: "failed",
          iconFailed: "x-circle",
          failedText: t.ai.failed,
        });
      }
    }
    if (isAbortError(err)) {
      if (!firstTurn) {
        const stopId = addMessage({
          type: "ai-response",
          content: t.ai.interrupted,
        });
        if (runSteps.length > 0) setAgentSteps(stopId, runSteps);
      }
    } else {
      const { message, code } = describeProviderError(
        err,
        t,
        activeProvider.name
      );
      const errId = addMessage({
        type: "ai-response",
        content: `${t.ai.errorPrefix} ${message}`,
        isError: true,
        errorCode: code,
      });
      if (runSteps.length > 0) setAgentSteps(errId, runSteps);
    }
  } finally {
    setStreamingMessageId(null);
    endStreamTimer();
    useChatStore.getState().endTurn(chatId);
    abortRef.current = null;
  }
}
