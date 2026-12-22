/**
 * Selectable AI vision models (all served through Replicate by the Supabase Edge Functions).
 * The selection is stored in localStorage and sent with every AI request as `model`.
 */
export interface AiModelOption {
  id: string; // Replicate "owner/name"
  label: string;
  tier: 'best' | 'fast' | 'cheap' | 'custom';
  note: string;
}

export const AI_MODEL_OPTIONS: AiModelOption[] = [
  {
    id: 'google/gemini-3-pro',
    label: 'Gemini 3 Pro',
    tier: 'best',
    note: 'Most accurate for drawings (default). Slowest & most expensive.',
  },
  {
    id: 'openai/gpt-4.1',
    label: 'GPT-4.1',
    tier: 'fast',
    note: 'Strong vision, mid price. Good middle ground.',
  },
  {
    id: 'openai/gpt-4.1-mini',
    label: 'GPT-4.1 mini',
    tier: 'cheap',
    note: 'Cheap & fast for testing. May miss small dimensions / bbox is less precise.',
  },
  {
    id: 'openai/gpt-4o-mini',
    label: 'GPT-4o mini',
    tier: 'cheap',
    note: 'Cheapest. Fine for PFD / PFMEA text tasks, weakest on drawings.',
  },
];

export const DEFAULT_AI_MODEL = 'google/gemini-3-pro';
const STORAGE_KEY = 'ppap_wm_ai_model_v1';

export function getSelectedAiModel(): string {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && /^[\w.-]+\/[\w.-]+$/.test(v)) return v;
  } catch {
    // ignore
  }
  return DEFAULT_AI_MODEL;
}

export function setSelectedAiModel(id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
    window.dispatchEvent(new CustomEvent('ppap-ai-model-changed', { detail: id }));
  } catch {
    // ignore
  }
}

export function aiModelLabel(id: string): string {
  return AI_MODEL_OPTIONS.find((m) => m.id === id)?.label || id;
}
