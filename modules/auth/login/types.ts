import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email('El formato del correo es inválido.'),
  password: z.string().min(1, 'La contraseña es requerida.'),
  workspace: z.enum(["associate", "institutional"]).optional(),
});

export type LoginInputDTO = z.infer<typeof loginSchema>;

export interface LoginRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
  os?: string | null;
  browser?: string | null;
}

export interface LoginState {
  success: boolean;
  message?: string;
  errors?: {
    email?: string[];
    password?: string[];
  };
}