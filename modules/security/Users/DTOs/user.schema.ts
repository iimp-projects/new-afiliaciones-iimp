import { z } from "zod";
import { DocumentType, UserType } from "@prisma/client";


export const createUserSchema = z.object({
  documentType: z.nativeEnum(DocumentType, { message: "Tipo de documento inválido." }),
  documentNumber: z.string().min(8, "El número de documento debe tener al menos 8 caracteres."),
  firstName: z.string().min(2, "El nombre es obligatorio."),
  paternalLastName: z.string().min(2, "El apellido paterno es obligatorio."),
  maternalLastName: z.string().optional(),
  email: z
    .string()
    .email("El correo electrónico no es válido.")
    .transform((value) => value.trim().toLowerCase()),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres."),
  confirmPassword: z.string().min(1, "Debe confirmar la contraseña."),
  roleId: z.coerce.number().min(1, "Debe seleccionar un rol."),
  userType: z.nativeEnum(UserType).default(UserType.VALIDATOR),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Las contraseñas no coinciden.",
  path: ["confirmPassword"],
});

export const updateUserSchema = z.object({
  id: z.coerce.number(),
  documentType: z.nativeEnum(DocumentType, { message: "Tipo de documento inválido." }),
  documentNumber: z.string().min(8, "El número de documento debe tener al menos 8 caracteres."),
  firstName: z.string().min(2, "El nombre es obligatorio."),
  paternalLastName: z.string().min(2, "El apellido paterno es obligatorio."),
  maternalLastName: z.string().optional(),
  email: z.string().email("El correo electrónico no es válido."),
  roleId: z.coerce.number().min(1, "Debe seleccionar un rol."),
  additionalRoleIds: z.array(z.coerce.number().int().positive()).optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;