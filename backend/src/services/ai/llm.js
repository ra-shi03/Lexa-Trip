import gemini from './providers/gemini.js';
import openai from './providers/openai.js';
import claude from './providers/claude.js';
import { getSettings } from '../settings.service.js';

/**
 * The one door to a language model. Which company and model is chosen in Admin → Developer → AI model
 * (`settings.integrations.ai`); keys come from Env management / .env. To add a company, write an adapter in
 * providers/ with the same shape and list it here — nothing else changes.
 */
export const AI_PROVIDERS = [gemini, openai, claude];
export const aiProvider = (id) => AI_PROVIDERS.find((p) => p.id === id);

/** The provider and model in use; null while AI is switched off */
export async function currentAi() {
  const chosen = (await getSettings()).integrations.ai || {};
  const provider = aiProvider(chosen.provider || 'gemini');
  if (!provider) return null;
  return { provider, model: chosen.model || provider.defaultModel(), key: provider.key() };
}

export async function isAiConfigured() {
  const ai = await currentAi();
  return Boolean(ai?.key && ai.model);
}

/** Models don't all return bare JSON, so the outermost object is taken when they add text around it */
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('The AI did not answer in the expected format');
    return JSON.parse(m[0]);
  }
}

export async function generate({ system, messages, json = false, temperature = 0.6, maxTokens = 2048 }, use) {
  const ai = use || (await currentAi());
  if (!ai?.key || !ai.model) throw new Error('AI is not set up');
  const text = await ai.provider.generate({ key: ai.key, model: ai.model, system, messages, json, temperature, maxTokens });
  if (!text) throw new Error('The AI returned an empty answer');
  return json ? parseJson(text) : text;
}
