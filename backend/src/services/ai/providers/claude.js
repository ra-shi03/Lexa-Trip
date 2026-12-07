import { env } from '../../../config/env.js';
import { request } from './http.js';

const BASE = 'https://api.anthropic.com/v1';
const auth = (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' });

export default {
  id: 'claude',
  label: 'Anthropic Claude',
  keyName: 'ANTHROPIC_API_KEY',
  key: () => env.ai.anthropicKey,
  defaultModel: () => 'claude-opus-5-5',

  async generate({ key, model, system, messages }) {
    // Only parameters every model accepts: newer ones refuse temperature and thinking settings. max_tokens is a
    // ceiling that includes the model's thinking, so it is generous; only the tokens used are billed.
    const first = messages.findIndex((m) => m.role !== 'assistant'); // a chat must open with the guest
    const data = await request(`${BASE}/messages`, {
      headers: auth(key),
      body: { model, max_tokens: 16000, system, messages: messages.slice(Math.max(first, 0)).map(({ role, content }) => ({ role, content })) },
    });
    if (data.stop_reason === 'refusal') throw new Error('The model declined to answer');
    return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  },

  async models(key) {
    const data = await request(`${BASE}/models?limit=100`, { headers: auth(key) });
    return (data.data || []).map((m) => m.id);
  },
};
