import { z } from 'zod';
import { LANGUAGES, translateTexts } from '../../services/translate.service.js';

export const schemas = {
  translate: z.object({
    target: z.enum(LANGUAGES),
    texts: z.array(z.string().min(1).max(500)).min(1).max(100)
      .refine((list) => list.reduce((n, t) => n + t.length, 0) <= 5000, 'Too much text in one request'),
  }),
};

export async function translate(req, res) {
  const { texts, target } = req.body;
  res.json({ success: true, data: { translations: await translateTexts(texts, target) } });
}
