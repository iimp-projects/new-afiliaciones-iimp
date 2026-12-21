import { redirect } from "next/navigation";
import { contextService } from "@/modules/auth/context/service";
import { switchWorkspaceAction } from "@/modules/auth/session/Actions/switchWorkspaceAction";

export const dynamic = "force-dynamic";

function getProfilePresentation(slug: string, name: string) {
  if (slug === "ASOCIADO_ACTIVO" || slug === "ASOCIADO_ESTUDIANTE") {
    return {
      title: "Portal de Asociados",
      description: "Mi cuenta, membresía, carné virtual, avales, pagos y beneficios.",
    };
  }
  if (slug === "COMITE_EVALUADOR") {
    return {
      title: name || "Comité Evaluador",
      description: "Evaluación de postulaciones y expedientes asignados.",
    };
  }
  return {
    title: name || "Acceso institucional",
    description: "Panel institucional según los permisos del perfil.",
  };
}

export default async function SelectProfilePage() {
  const user = await contextService.requireAuth();
  const roles = user.availableRoles ?? [];

  if (roles.length <= 1) {
    redirect("/intranet");
  }

  return (
    <main className="min-h-screen w-full bg-surface-container-lowest flex items-center justify-center px-6 py-10 font-sans antialiased">
      <div className="w-full max-w-2xl">
        <div className="text-center mb-8 flex flex-col items-center">
          <div className="bg-surface p-4 rounded-2xl border border-outline-variant mb-4 shadow-sm">
            <img src="/images/logo-iimp.png" alt="Logo IIMP" className="h-12 w-auto object-contain" />
          </div>
          <h1 className="text-3xl font-extrabold text-on-surface tracking-tight">
            Selecciona tu perfil
          </h1>
          <p className="text-sm font-medium text-secondary mt-2">
            {user.person.firstName} {user.person.paternalLastName}, elige cómo quieres ingresar.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {roles.map((role) => {
            const presentation = getProfilePresentation(role.slug, role.name);
            return (
              <form key={role.id} action={switchWorkspaceAction.bind(null, role.id)}>
                <button
                  type="submit"
                  className="w-full h-full text-left bg-surface border border-outline-variant rounded-2xl p-6 hover:border-primary hover:shadow-lg hover:shadow-primary/10 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <span className="inline-flex items-center rounded-full bg-primary-container/30 text-primary text-[10px] font-black uppercase tracking-wider px-3 py-1 mb-4">
                    {role.slug.replace(/_/g, " ")}
                  </span>
                  <span className="block text-lg font-extrabold text-on-surface mb-1">
                    {presentation.title}
                  </span>
                  <span className="block text-sm font-medium text-secondary leading-relaxed">
                    {presentation.description}
                  </span>
                  <span className="mt-5 inline-flex items-center text-sm font-bold text-primary">
                    Ingresar como este perfil
                  </span>
                </button>
              </form>
            );
          })}
        </div>
      </div>
    </main>
  );
}
