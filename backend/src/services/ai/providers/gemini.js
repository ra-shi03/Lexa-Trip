import { env } from '../../../config/env.js';
import { request } from './http.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export default {
  id: 'gemini',
  label: 'Google Gemini',
  keyName: 'GEMINI_API_KEY',
  key: () => env.ai.geminiKey,
  defaultModel: () => 'gemini-2.5-flash',

  async generate({ key, model, system, messages, json, temperature, maxTokens }) {
    const data = await request(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      headers: { 'x-goog-api-key': key },
      body: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { temperature, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
      },
    });
    return data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  },

  async models(key) {
    const data = await request(`${BASE}?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    return (data.models || []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  },
};
