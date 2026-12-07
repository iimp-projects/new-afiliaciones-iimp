import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { CredentialType, DocumentType, UserStatus, UserType } from "@prisma/client";

/**
 * Crea/actualiza una cuenta LOCAL exclusiva para la validación visual de Tarifas.
 * No modifica cuentas reales. Requiere QA_TARIFFS_EMAIL y QA_TARIFFS_PASSWORD.
 */
async function main() {
  const email = process.env.QA_TARIFFS_EMAIL?.trim().toLowerCase();
  const password = process.env.QA_TARIFFS_PASSWORD;
  const roleSlug = process.env.QA_TARIFFS_ROLE?.trim() || "SYSTEM_ADMIN";
  const name = process.env.QA_TARIFFS_NAME?.trim() || "QA Tarifas Local";
  if (!email || !password || password.length < 16) {
    throw new Error("Define QA_TARIFFS_EMAIL y QA_TARIFFS_PASSWORD (mínimo 16 caracteres).");
  }

  const role = await prisma.role.findUnique({ where: { slug: roleSlug }, select: { id: true } });
  if (!role) throw new Error(`No existe el rol ${roleSlug} en la base local.`);

  const documentNumber = process.env.QA_TARIFFS_DOCUMENT?.trim() || "99000001";
  const userType = roleSlug === "SYSTEM_ADMIN" ? UserType.SYSTEM_ADMIN : UserType.VALIDATOR;
  const person = await prisma.person.upsert({
    where: { documentType_documentNumber: { documentType: DocumentType.DNI, documentNumber } },
    update: {},
    create: {
      documentType: DocumentType.DNI,
      documentNumber,
      firstName: "QA",
      paternalLastName: "Tarifas",
      maternalLastName: "Local",
    },
    select: { id: true },
  });

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      status: UserStatus.ACTIVE,
      type: userType,
      roleId: role.id,
      personId: person.id,
      mustChangePassword: false,
      emailVerified: new Date(),
      name,
    },
    create: {
      email,
      status: UserStatus.ACTIVE,
      type: userType,
      roleId: role.id,
      personId: person.id,
      mustChangePassword: false,
      emailVerified: new Date(),
      name,
    },
    select: { id: true },
  });

  const hash = await bcrypt.hash(password, 12);
  const credential = await prisma.credential.findFirst({ where: { userId: user.id, type: CredentialType.PASSWORD }, select: { id: true } });
  if (credential) {
    await prisma.credential.update({ where: { id: credential.id }, data: { secret: hash, isActive: true } });
  } else {
    await prisma.credential.create({ data: { userId: user.id, type: CredentialType.PASSWORD, secret: hash, isActive: true } });
  }

  console.log(JSON.stringify({ email, role: roleSlug, userId: user.id, localOnly: true }, null, 2));
}

main()
  .catch((error) => {
    console.error("[qa-tariffs-user] Falló la preparación de la cuenta local.");
    if (error instanceof Error) console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
