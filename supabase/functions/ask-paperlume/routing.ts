/**
 * ask-paperlume — which model a message goes to
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C).
 *
 * The choice comes with the request. The preference for Analyze and Suggest is
 * neither read nor written here. And unlike those two operations, nothing falls back:
 * the user confirms a disclosure that names one provider, one model and one level, so
 * a choice that cannot be used is refused, and never replaced by another one.
 *
 *  * Who may choose: accounts with `can_select_ai_model`. Being a tester of the pilot
 *    gives no such right. Everybody else gets PaperLume's default model with its
 *    Automatic level.
 *  * What can be chosen: catalog rows that are enabled and selectable, from a provider
 *    that is registered and has a key, and levels the row lists, if the row lets a user
 *    choose one and the provider's adapter accepts it.
 *  * Automatic is the level the catalog names for the Suggest operation. The two tasks
 *    are alike, a short text turned into a small structured answer, and the catalog has
 *    no column of its own for this one. A model without that level cannot be used.
 */
import { getAiProviderAdapter, isRegisteredAiProvider, type RegisteredAiProvider } from "../_shared/aiProviderRegistry.ts";
import { resolveAiProviderCredential } from "../_shared/aiProviderCredentials.ts";
import { resolveAiOutputCeiling } from "../_shared/aiReasoningPolicy.ts";
import { isAiReasoningLevel, type AiCallPolicy, type AiProviderModel, type AiReasoningLevel } from "../_shared/aiProvider.ts";
import {
  ASK_DISCLOSURE_TEXT,
  ASK_DISCLOSURE_VERSION,
  ASK_NOT_SENT,
  ASK_SENT,
  type AskDisclosure,
  type AskModelOption,
  type AskSelection,
  type AskSelectionProblem,
} from "../_shared/askPaperLume/contract.ts";
import { callDatabase, firstRow, hex, LOOKUP_TIMEOUT_MS, type CallerClient } from "./database.ts";

/** One row of the catalog that can be used right now. */
interface UsableModel {
  readonly id: string;
  readonly name: string;
  readonly provider: RegisteredAiProvider;
  readonly providerModel: string;
  readonly selectable: boolean;
  /** Levels the row lists and the adapter accepts. */
  readonly levels: readonly AiReasoningLevel[];
  readonly levelsSelectable: boolean;
  readonly automatic: AiReasoningLevel;
  readonly apiKey: string;
}

export interface Catalog {
  readonly canChoose: boolean;
  readonly models: readonly UsableModel[];
  readonly systemDefault: AiProviderModel<RegisteredAiProvider>;
}

/** The one place a message goes to, and the terms on which. */
export interface Route {
  readonly model: AiProviderModel<RegisteredAiProvider>;
  readonly source: "system_default" | "request";
  readonly policy: AiCallPolicy<AiReasoningLevel>;
  readonly apiKey: string;
  readonly disclosure: AskDisclosure;
  readonly confirmation: string;
}

export type RouteResult = { readonly ok: true; readonly route: Route } | { readonly ok: false; readonly problem: AskSelectionProblem };

const PROVIDER_NAMES: Readonly<Record<RegisteredAiProvider, string>> = Object.freeze({ google: "Google", anthropic: "Anthropic", openai: "OpenAI" });

const CATALOG_COLUMNS = "id,provider,provider_model,display_name,enabled,selectable,reasoning_levels,reasoning_selectable,auto_suggest_reasoning_level";
/** More rows than the catalog will ever have. A full page would mean that some were not read. */
const CATALOG_PAGE = 200;

const isText = (value: unknown): value is string => typeof value === "string" && value !== "" && value === value.trim();

function readModel(row: Record<string, unknown>, readKey: (envName: string) => string | null): UsableModel | null {
  const { id, provider, provider_model: providerModel, display_name: name, reasoning_levels: listed, auto_suggest_reasoning_level: automatic } = row;
  if (row.enabled !== true || !isText(id) || !isText(providerModel) || !isText(name) || !isRegisteredAiProvider(provider)) return null;
  const adapter = getAiProviderAdapter(provider);
  const levels = (Array.isArray(listed) ? listed : []).filter(isAiReasoningLevel)
    .filter((level) => adapter.supportsReasoningLevel(level) && (adapter.supportsReasoningLevelForModel?.(providerModel, level as never) ?? true));
  if (!isAiReasoningLevel(automatic) || !levels.includes(automatic)) return null;
  const credential = resolveAiProviderCredential(provider, readKey);
  if (!credential.ok) return null;
  return { id, name, provider, providerModel, selectable: row.selectable === true, levels, levelsSelectable: row.reasoning_selectable === true, automatic, apiKey: credential.apiKey };
}

/** Read the catalog and the caller's right to choose, both with the caller's own token. Null when either cannot be read. */
export async function readCatalog(
  client: CallerClient,
  createTimeoutSignal: (ms: number) => AbortSignal,
  systemDefault: AiProviderModel<RegisteredAiProvider>,
  readKey: (envName: string) => string | null,
): Promise<Catalog | null> {
  const [access, rows] = await Promise.all([
    callDatabase(client.rpc("get_current_user_access"), createTimeoutSignal, LOOKUP_TIMEOUT_MS),
    callDatabase(
      client.from("ai_model_catalog").select(CATALOG_COLUMNS).order("sort_order", { ascending: true }).order("id", { ascending: true }).limit(CATALOG_PAGE),
      createTimeoutSignal,
      LOOKUP_TIMEOUT_MS,
    ),
  ]);
  const account = access.ok ? firstRow(access.data) : null;
  if (!account || !rows.ok || !Array.isArray(rows.data) || rows.data.length >= CATALOG_PAGE) return null;
  return {
    canChoose: account.can_select_ai_model === true,
    models: rows.data.flatMap((entry) => readModel(firstRow(entry) ?? {}, readKey) ?? []),
    systemDefault,
  };
}

/** The choices of an account. An account that may not choose gets none: its only route is the default. */
export function modelOptions(catalog: Catalog): readonly AskModelOption[] {
  if (!catalog.canChoose) return [];
  return catalog.models.filter(({ selectable }) => selectable).map(({ id, name, provider, automatic, levels, levelsSelectable }) => ({
    id, name, provider, provider_name: PROVIDER_NAMES[provider], automatic, levels: levelsSelectable ? levels : [],
  }));
}

/**
 * What a confirmation stands for: the disclosure, the words that explain it and the model
 * name the provider is called with. It is no secret and no permission. It stops being
 * valid when any of these changes, so that the user is asked again.
 */
async function confirmationOf(disclosure: AskDisclosure, providerModel: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([disclosure, ASK_DISCLOSURE_TEXT, providerModel]))));
}

/** Resolve one selection, or say why it cannot be used. */
export async function resolveRoute(catalog: Catalog, selection: AskSelection): Promise<RouteResult> {
  const refused = (problem: AskSelectionProblem): RouteResult => ({ ok: false, problem });
  const { systemDefault } = catalog;
  if (!catalog.canChoose && (selection.model !== null || selection.reasoning !== null)) return refused("choice_not_allowed");
  let model: UsableModel | undefined;
  if (selection.model === null) {
    model = catalog.models.find((entry) => entry.provider === systemDefault.provider && entry.providerModel === systemDefault.providerModel);
    if (!model) return refused("default_unavailable");
  } else {
    model = catalog.models.find((entry) => entry.id === selection.model && entry.selectable);
    if (!model) return refused("model_unavailable");
  }
  let level = model.automatic;
  if (selection.reasoning !== null) {
    const chosen = model.levelsSelectable ? model.levels.find((entry) => entry === selection.reasoning) : undefined;
    if (!chosen) return refused("reasoning_unavailable");
    level = chosen;
  }
  const target = { provider: model.provider, providerModel: model.providerModel };
  const reasoning = { kind: "level", level } as const;
  const disclosure: AskDisclosure = {
    version: ASK_DISCLOSURE_VERSION,
    provider: model.provider,
    provider_name: PROVIDER_NAMES[model.provider],
    model: model.id,
    model_name: model.name,
    reasoning: { source: selection.reasoning === null ? "automatic" : "manual", level },
    sent: ASK_SENT,
    not_sent: ASK_NOT_SENT,
  };
  return {
    ok: true,
    route: {
      model: target,
      source: selection.model === null ? "system_default" : "request",
      policy: { reasoning, maxOutputTokens: resolveAiOutputCeiling("ask", target, reasoning) },
      apiKey: model.apiKey,
      disclosure,
      confirmation: await confirmationOf(disclosure, model.providerModel),
    },
  };
}
