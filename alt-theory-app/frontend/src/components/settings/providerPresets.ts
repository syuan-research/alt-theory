import type { ApiType, ConfigModel } from "@/api/types";

export type PresetRegionId = "cn" | "global" | "sgp" | "ams";

export interface PresetRegionOption {
  id: PresetRegionId;
  label: string;
  providerName: string;
  baseUrl: string;
  api?: ApiType;
  keyUrl?: string;
  docsUrl?: string;
  aliases: string[];
}

export interface ProviderPresetItem {
  id: string;
  brand: string;
  kindLabel: string;
  category: "plan" | "payg";
  /** Exceptions (e.g. DeepSeek Platform, OpenRouter) shown in the default browse list. */
  featured?: boolean;
  api: ApiType;
  models: ConfigModel[];
  description?: string;
  docsUrl?: string;
  docsVerified?: string;
  keyUrl?: string;
  /** Regional variants: 1 row in the dropdown, segmented toggle after selection. */
  regions?: PresetRegionOption[];
  /** Non-regional preset fields. */
  providerName?: string;
  baseUrl?: string;
  searchAliases?: string[];
  manualModelList?: boolean;
}

export const PROVIDER_PRESETS: ProviderPresetItem[] = [
  // --- Featured / Plan entries (visible by default while browsing) ---
  {
    id: "deepseek",
    brand: "DeepSeek Platform",
    kindLabel: "API",
    category: "payg",
    featured: true,
    api: "openai-completions",
    providerName: "deepseek-official",
    baseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    docsUrl: "https://api-docs.deepseek.com/guides/thinking_mode/",
    docsVerified: "2026-12",
    searchAliases: ["deepseek", "ds", "api"],
    models: [
      {
        id: "deepseek-flash",
        reasoning: true,
        input: ["text", "image"],
        thinkingLevels: ["low", "high", "max"],
        compat: {
          thinkingFormat: "deepseek",
          requiresReasoningContentOnAssistantMessages: true,
        },
      },
      {
        id: "deepseek-v4-pro",
        reasoning: true,
        input: ["text", "image"],
        thinkingLevels: ["low", "high", "max"],
        compat: {
          thinkingFormat: "deepseek",
          requiresReasoningContentOnAssistantMessages: true,
        },
      },
    ],
  },
  {
    id: "kimi-code",
    brand: "Kimi Code",
    kindLabel: "Coding Plan",
    category: "plan",
    api: "openai-completions",
    docsUrl: "https://www.kimi.com/code/docs/en/kimi-code/models.html",
    docsVerified: "2026-12",
    searchAliases: ["kimi", "moonshot", "coding", "plan"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "kimi-code-cn",
        baseUrl: "https://api.kimi.com/coding/v1",
        keyUrl: "https://www.kimi.com/code/console",
        aliases: ["cn", "china", "中国", "中國", "国内", "國內"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "kimi-code-global",
        baseUrl: "https://api.kimi.ai/coding/v1",
        keyUrl: "https://www.kimi.ai/code/console",
        aliases: ["global", "intl", "international", "国际", "國際", "海外"],
      },
    ],
  },
  {
    id: "xiaomi-mimo-token-plan",
    brand: "Xiaomi MiMo Token Plan",
    kindLabel: "Token Plan",
    category: "plan",
    api: "openai-completions",
    docsUrl: "https://mimo.mi.com/docs/en-US/quick-start/usage-guide/text-generation/deep-thinking",
    docsVerified: "2026-12",
    searchAliases: ["mimo", "xiaomi", "小米", "token", "plan"],
    manualModelList: true,
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "xiaomi-mimo-token-plan-cn",
        baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
        aliases: ["cn", "china", "中国", "中國", "国内", "國內"],
      },
      {
        id: "sgp",
        label: "Singapore",
        providerName: "xiaomi-mimo-token-plan-sgp",
        baseUrl: "https://token-plan-sgp.xiaomimimo.com/v1",
        aliases: ["sgp", "sg", "singapore", "新加坡", "国际", "國際", "global"],
      },
      {
        id: "ams",
        label: "Europe",
        providerName: "xiaomi-mimo-token-plan-ams",
        baseUrl: "https://token-plan-ams.xiaomimimo.com/v1",
        aliases: ["ams", "eu", "europe", "欧洲", "歐洲", "amsterdam"],
      },
    ],
  },
  {
    id: "stepfun-step-plan",
    brand: "StepFun Step Plan",
    kindLabel: "Step Plan",
    category: "plan",
    api: "openai-completions",
    docsUrl: "https://platform.stepfun.ai/docs/en/guides/developer/reasoning",
    docsVerified: "2026-12",
    searchAliases: ["stepfun", "step", "阶跃", "階躍", "plan"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "stepfun-step-plan-cn",
        baseUrl: "https://api.stepfun.com/step_plan/v1",
        aliases: ["cn", "china", "中国", "中國", "国内", "國內"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "stepfun-step-plan-global",
        baseUrl: "https://api.stepfun.ai/step_plan/v1",
        aliases: ["global", "intl", "international", "国际", "國際", "海外"],
      },
    ],
  },
  {
    id: "glm-coding-plan",
    brand: "Zhipu / Z.ai GLM Coding Plan",
    kindLabel: "Coding Plan",
    category: "plan",
    api: "openai-completions",
    docsUrl: "https://docs.z.ai/guides/capabilities/thinking",
    docsVerified: "2026-12",
    searchAliases: ["glm", "zhipu", "智谱", "智譜", "zai", "z.ai", "coding", "plan"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "zhipu-glm-coding-cn",
        baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
        docsUrl: "https://docs.bigmodel.cn/cn/guide/capabilities/thinking",
        aliases: ["cn", "china", "zhipu", "bigmodel", "中国", "中國", "智谱", "智譜"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "zai-glm-coding-global",
        baseUrl: "https://api.z.ai/api/coding/paas/v4",
        docsUrl: "https://docs.z.ai/guides/capabilities/thinking",
        aliases: ["global", "intl", "zai", "z.ai", "国际", "國際", "海外"],
      },
    ],
  },
  {
    id: "minimax-token-plan",
    brand: "MiniMax Token Plan",
    kindLabel: "Token Plan",
    category: "plan",
    api: "openai-completions",
    docsUrl: "https://platform.minimax.io/docs/guides/text-models-matrix",
    docsVerified: "2026-12",
    searchAliases: ["minimax", "mmx", "m4", "token", "coding", "plan"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "minimax-plan-cn",
        baseUrl: "https://api.minimaxi.com/v1",
        docsUrl: "https://platform.minimaxi.com/docs/api-reference/text-anthropic-api",
        aliases: ["cn", "china", "minimaxi", "中国", "中國", "国内", "國內"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "minimax-plan-global",
        baseUrl: "https://api.minimax.io/v1",
        docsUrl: "https://platform.minimax.io/docs/guides/text-models-matrix",
        aliases: ["global", "intl", "international", "国际", "國際", "海外"],
      },
    ],
  },
  {
    id: "opencode-go",
    brand: "OpenCode Go",
    kindLabel: "Plan",
    category: "plan",
    api: "openai-completions",
    providerName: "opencode-go-openai",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    keyUrl: "https://opencode.ai/console/",
    docsUrl: "https://opencode.ai/docs/console/go/",
    docsVerified: "2026-12",
    searchAliases: ["opencode", "zen", "go", "plan", "global", "国际", "國際"],
    models: [],
  },
  {
    id: "commandcode",
    brand: "Command Code",
    kindLabel: "Plan",
    category: "plan",
    api: "openai-completions",
    providerName: "commandcode",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    docsUrl: "https://commandcode.ai/docs/provider",
    docsVerified: "2026-12",
    searchAliases: ["commandcode", "command code", "cc", "plan", "global", "国际", "國際"],
    models: [],
  },
  {
    id: "openrouter",
    brand: "OpenRouter",
    kindLabel: "API / Free",
    category: "payg",
    featured: true,
    api: "openai-completions",
    providerName: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    description: "One OpenRouter key for many upstream models, including free options.",
    searchAliases: ["openrouter", "or", "free", "免费", "免費", "api"],
    models: [{ id: "anthropic/claude-sonnet-4", input: ["text", "image"] }],
  },

  // --- Pay-as-you-go APIs (hidden by default when browsing; shown on search or expand) ---
  {
    id: "moonshot-api",
    brand: "Kimi / Moonshot API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "openai-completions",
    docsUrl: "https://platform.moonshot.ai/docs/guide/use-reasoning-effort",
    docsVerified: "2026-12",
    searchAliases: ["moonshot", "kimi", "月之暗面", "api", "payg"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "moonshot-api-cn",
        baseUrl: "https://api.moonshot.cn/v1",
        aliases: ["cn", "china", "中国", "中國"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "moonshot-api-global",
        baseUrl: "https://api.moonshot.ai/v1",
        aliases: ["global", "intl", "国际", "國際"],
      },
    ],
  },
  {
    id: "xiaomi-mimo-api",
    brand: "Xiaomi MiMo API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "openai-completions",
    docsUrl: "https://mimo.mi.com/docs/en-US/quick-start/usage-guide/text-generation/deep-thinking",
    docsVerified: "2026-12",
    searchAliases: ["mimo", "xiaomi", "小米", "api", "payg"],
    manualModelList: true,
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "xiaomi-mimo-api-cn",
        baseUrl: "https://api.xiaomimimo.com/v1",
        aliases: ["cn", "china", "中国", "中國"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "xiaomi-mimo-api-global",
        baseUrl: "https://api.xiaomimimo.com/v1",
        aliases: ["global", "intl", "国际", "國際"],
      },
    ],
  },
  {
    id: "stepfun-api",
    brand: "StepFun API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "openai-completions",
    docsUrl: "https://platform.stepfun.ai/docs/en/guides/developer/reasoning",
    docsVerified: "2026-12",
    searchAliases: ["stepfun", "step", "阶跃", "階躍", "api", "payg"],
    models: [],
    regions: [
      {
        id: "cn",
        label: "China",
        providerName: "stepfun-api-cn",
        baseUrl: "https://api.stepfun.com/v1",
        aliases: ["cn", "china", "中国", "中國"],
      },
      {
        id: "global",
        label: "Global",
        providerName: "stepfun-api-global",
        baseUrl: "https://api.stepfun.ai/v1",
        aliases: ["global", "intl", "国际", "國際"],
      },
    ],
  },
  {
    id: "openai-api",
    brand: "OpenAI API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "openai-responses",
    providerName: "openai-api",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    searchAliases: ["openai", "gpt", "api", "payg"],
    models: [],
  },
  {
    id: "anthropic-api",
    brand: "Anthropic API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "anthropic-messages",
    providerName: "anthropic-api",
    baseUrl: "https://api.anthropic.com",
    keyUrl: "https://console.anthropic.com/settings/keys",
    searchAliases: ["anthropic", "claude", "api", "payg"],
    models: [],
  },
  {
    id: "google-gemini-api",
    brand: "Google Gemini API",
    kindLabel: "Pay-as-you-go",
    category: "payg",
    api: "google-generative-ai",
    providerName: "google-gemini-api",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyUrl: "https://aistudio.google.com/apikey",
    searchAliases: ["google", "gemini", "api", "payg"],
    models: [],
  },
];

export const MANUAL_MODEL_PROVIDER_NAMES = new Set([
  "xiaomi-mimo-token-plan-cn",
  "xiaomi-mimo-token-plan-sgp",
  "xiaomi-mimo-token-plan-ams",
  "xiaomi-mimo-api-cn",
  "xiaomi-mimo-api-global",
]);

export interface FilteredPresetResult {
  primary: Array<{ preset: ProviderPresetItem; matchedRegion?: PresetRegionId }>;
  payg: Array<{ preset: ProviderPresetItem; matchedRegion?: PresetRegionId }>;
}

export function filterProviderPresets(query: string): FilteredPresetResult {
  const q = query.trim().toLowerCase();
  const primary: FilteredPresetResult["primary"] = [];
  const payg: FilteredPresetResult["payg"] = [];

  for (const preset of PROVIDER_PRESETS) {
    let matchedRegion: PresetRegionId | undefined;
    let matches = !q;

    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      const baseText = [
        preset.brand,
        preset.id,
        preset.kindLabel,
        preset.providerName ?? "",
        ...(preset.searchAliases ?? []),
      ]
        .join(" ")
        .toLowerCase();

      const nonRegionTokens: string[] = [];
      for (const tok of tokens) {
        let isRegionAlias = false;
        if (preset.regions) {
          for (const reg of preset.regions) {
            if (reg.aliases.some((alias) => alias.toLowerCase() === tok)) {
              matchedRegion = reg.id;
              isRegionAlias = true;
              break;
            }
          }
        }
        if (!isRegionAlias) nonRegionTokens.push(tok);
      }

      if (nonRegionTokens.length === 0 && matchedRegion) {
        matches = true;
      } else if (
        nonRegionTokens.every((tok) => {
          if (baseText.includes(tok)) return true;
          if (
            preset.regions?.some((reg) => {
              const hit = reg.aliases.some((alias) => alias.toLowerCase().includes(tok));
              if (hit && !matchedRegion) matchedRegion = reg.id;
              return hit;
            })
          ) {
            return true;
          }
          return false;
        })
      ) {
        matches = true;
      }
    }

    if (!matches) continue;
    const isPrimary = preset.category === "plan" || Boolean(preset.featured);
    if (isPrimary) primary.push({ preset, matchedRegion });
    else payg.push({ preset, matchedRegion });
  }

  return { primary, payg };
}

export function resolvePresetRegion(
  preset: ProviderPresetItem,
  regionId?: PresetRegionId,
): PresetRegionOption | undefined {
  if (!preset.regions?.length) return undefined;
  return preset.regions.find((r) => r.id === regionId) ?? preset.regions[0];
}

export function findPresetDocsForProvider(
  providerName: string,
  baseUrl?: string,
): { brand: string; docsUrl: string; docsVerified: string } | null {
  const lowerName = providerName.trim().toLowerCase();
  const lowerUrl = (baseUrl ?? "").trim().toLowerCase();

  for (const preset of PROVIDER_PRESETS) {
    if (preset.providerName?.toLowerCase() === lowerName) {
      if (preset.docsUrl && preset.docsVerified) {
        return { brand: preset.brand, docsUrl: preset.docsUrl, docsVerified: preset.docsVerified };
      }
    }
    if (preset.regions) {
      for (const reg of preset.regions) {
        const docsUrl = reg.docsUrl ?? preset.docsUrl;
        if (
          (reg.providerName.toLowerCase() === lowerName ||
            (lowerUrl && lowerUrl.startsWith(reg.baseUrl.toLowerCase().replace(/\/v1$/, "")))) &&
          docsUrl &&
          preset.docsVerified
        ) {
          return { brand: preset.brand, docsUrl, docsVerified: preset.docsVerified };
        }
      }
    }
    if (
      lowerUrl &&
      preset.baseUrl &&
      lowerUrl.startsWith(preset.baseUrl.toLowerCase().replace(/\/v1$/, "")) &&
      preset.docsUrl &&
      preset.docsVerified
    ) {
      return { brand: preset.brand, docsUrl: preset.docsUrl, docsVerified: preset.docsVerified };
    }
  }
  return null;
}
