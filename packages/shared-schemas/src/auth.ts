import { z } from 'zod';

export const LoginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const UserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  role: z.enum(['admin', 'operator', 'viewer']),
  createdAt: z.string().datetime(),
});

export type LoginBody = z.infer<typeof LoginBodySchema>;
export type User = z.infer<typeof UserSchema>;
