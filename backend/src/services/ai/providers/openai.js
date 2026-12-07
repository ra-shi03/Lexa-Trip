import { env } from '../../../config/env.js';
import { request } from './http.js';

const BASE = 'https://api.openai.com/v1';
const auth = (key) => ({ Authorization: `Bearer ${key}` });
/** The account's model list also holds speech, image and search-index models, which can't chat */
const NOT_CHAT = /embedding|whisper|tts|audio|realtime|transcribe|image|dall-e|moderation|search|instruct|sora/i;

export default {
  id: 'openai',
  label: 'OpenAI (ChatGPT)',
  keyName: 'OPENAI_API_KEY',
  key: () => env.ai.openaiKey,
  defaultModel: () => '', // chosen from the account's list

  async generate({ key, model, system, messages, json, maxTokens }) {
    // no temperature: several models refuse it. Thinking models spend part of the limit before answering.
    const data = await request(`${BASE}/chat/completions`, {
      headers: auth(key),
      body: {
        model,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(({ role, content }) => ({ role, content }))],
        max_completion_tokens: maxTokens + 6000,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      },
    });
    return data?.choices?.[0]?.message?.content || '';
  },

  async models(key) {
    const data = await request(`${BASE}/models`, { headers: auth(key) });
    return (data.data || []).map((m) => m.id).filter((id) => /^(gpt-|o\d|chatgpt)/.test(id) && !NOT_CHAT.test(id)).sort();
  },
};
