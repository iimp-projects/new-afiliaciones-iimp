// src/modules/navigation/Tests/NavigationService.test.ts
import { describe, it, expect, beforeAll } from "vitest";
import { NavigationService } from "../Services/NavigationService";
import type { IAuthorizationProvider } from "../Ports/IAuthorizationProvider";
import type { NavigationNode } from "../Models/NavigationNode";
import { bootstrapNavigationModules } from "../Registry/Root.registry";

// 1. MOCK: Simulamos el ContextService
class MockAuthProvider implements IAuthorizationProvider {
    constructor(private allowedPermissions: Set<string>, private affiliate = false, private roleSlug: string | null = null) {}

    async hasPermission(action: string, subject: string): Promise<boolean> {
        if (this.allowedPermissions.has("manage:all")) return true;
        return this.allowedPermissions.has(`${action}:${subject}`);
    }

    async isAffiliate(): Promise<boolean> { return this.affiliate; }
    async getRoleSlug(): Promise<string | null> { return this.roleSlug; }
}

// 2. SETUP: Cargamos el Registry
beforeAll(() => {
    bootstrapNavigationModules();
});

describe("NavigationService - restricciones por rol", () => {
    it("COMITE_EVALUADOR solo ve Panel Principal y Expedientes", async () => {
        const comite = new NavigationService(new MockAuthProvider(
            new Set(["read:applications", "read:associates"]),
            false,
            "COMITE_EVALUADOR",
        ));

        const tree = await comite.getAuthorizedTree();
        const ids = tree.flatMap((node) => [node.id, ...(node.children ?? []).map((child) => child.id)]);

        expect(tree.map((node) => node.id)).toEqual(["group-dashboard", "group-afiliaciones"]);
        expect(tree.find((node) => node.id === "group-afiliaciones")?.children?.map((child) => child.id)).toEqual([
            "nav-afiliaciones-expedientes",
        ]);
        expect(ids).not.toContain("group-comunicaciones");
        expect(ids).not.toContain("group-administracion");
        expect(ids).not.toContain("nav-afiliaciones-asociados");
    });
});

describe("NavigationService - Application Service", () => {

    it("Debe retornar el árbol completo y ordenado para un Super Administrador", async () => {
        const superAdminProvider = new MockAuthProvider(new Set(["manage:all"]));
        const service = new NavigationService(superAdminProvider);

        const tree = await service.getAuthorizedTree();

        expect(tree.map((node) => node.id)).toEqual([
            "group-dashboard",
            "group-afiliaciones",
            "group-eventos",
            "group-comunicaciones",
            "group-administracion",
        ]);

        const adminNode = tree.find((node) => node.id === "group-administracion");
        expect(adminNode).toBeDefined();
        expect(adminNode?.children?.length).toBe(5);
        expect(adminNode?.children?.map((child) => child.id)).toContain("nav-admin-pending-reviews");
    });

    it("oculta Roles y Permisos y Auditoría del Sistema para SUPER_ADMIN", async () => {
        const superAdminProvider = new MockAuthProvider(new Set(["manage:all"]));
        const service = new NavigationService(superAdminProvider);

        const tree = await service.getAuthorizedTree();
        const adminNode = tree.find((node) => node.id === "group-administracion");
        const childIds = (adminNode?.children ?? []).map((child) => child.id);

        expect(childIds).toContain("nav-security-users");
        expect(childIds).toContain("nav-security-system-settings");
        expect(childIds).toContain("nav-master-data");
        expect(childIds).not.toContain("nav-security-roles");
        expect(childIds).not.toContain("nav-security-audit");
    });

    it("Debe podar las rutas no autorizadas para un usuario limitado", async () => {
        const limitedProvider = new MockAuthProvider(new Set(["read:users"]));
        const service = new NavigationService(limitedProvider);

        const tree = await service.getAuthorizedTree();
        const adminNode = tree.find((node) => node.id === "group-administracion");

        expect(adminNode).toBeDefined();
        expect(adminNode?.children?.length).toBe(1);
        expect(adminNode?.children?.[0].id).toBe("nav-security-users");
    });

    it("Debe eliminar el grupo Administración si no tiene hijos autorizados", async () => {
        const noSecurityProvider = new MockAuthProvider(new Set(["read:dashboard"]));
        const service = new NavigationService(noSecurityProvider);

        const tree = await service.getAuthorizedTree();
        const adminNode = tree.find((node) => node.id === "group-administracion");

        expect(adminNode).toBeUndefined();
        expect(tree.find((node) => node.id === "group-dashboard")).toBeDefined();
    });

    it("retorna Mi perfil, Mis avales y OneMine para un asociado en modo solo perfil", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["read:memberships"]), true));
        const tree = await service.getAuthorizedTree();
        expect(tree.map((node) => node.id)).toEqual(["group-affiliate-account", "group-affiliate-library"]);
        expect(tree[0].children?.map((node) => node.id)).toEqual(["nav-affiliate-profile", "nav-affiliate-endorsements"]);
        expect(tree[1].children?.map((node) => node.id)).toEqual(["nav-affiliate-onemine"]);
    });

    it("no filtra el nodo OneMine de la navegación de un ASOCIADO_ACTIVO", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(), true));
        const tree = await service.getAuthorizedTree();

        const library = tree.find((node) => node.id === "group-affiliate-library");
        expect(library).toBeDefined();
        expect(library?.title).toBe("Biblioteca virtual");

        const onemine = library?.children?.find((node) => node.id === "nav-affiliate-onemine");
        expect(onemine).toMatchObject({
            title: "OneMine",
            href: "/api/integrations/onemine",
            icon: "BookOpen",
            openInNewTab: true,
        });
    });

    it("muestra Notificaciones a cualquier usuario administrativo sin exigir un permiso adicional", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set()));
        const tree = await service.getAuthorizedTree();
        const comunicaciones = tree.find((node) => node.id === "group-comunicaciones");

        const notif = comunicaciones?.children?.find((node) => node.id === "nav-notifications");
        expect(notif).toMatchObject({ title: "Notificaciones", href: "/intranet/notificaciones", icon: "Bell" });
        expect(notif).not.toHaveProperty("permission");
    });

    it("no expone Alertas como ítem separado (se accede desde la pestaña de Notificaciones)", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["manage:all"])));
        const tree = await service.getAuthorizedTree();
        const comunicaciones = tree.find((node) => node.id === "group-comunicaciones");
        const ids = (comunicaciones?.children ?? []).map((child) => child.id);

        expect(ids).toContain("nav-notifications");
        expect(ids).toContain("nav-correos-masivos");
        expect(ids).not.toContain("nav-operational-alerts");
    });

    it("ya no expone Mi perfil en el menú administrativo (se accede desde el Navbar)", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["manage:all"])));
        const tree = await service.getAuthorizedTree();
        const ids = tree.flatMap((node) => [node.id, ...(node.children ?? []).map((child) => child.id)]);

        expect(ids).not.toContain("nav-internal-profile");
        expect(ids).not.toContain("group-account");
    });
});

describe("NavigationService - Directorio de Asociados (read:associates)", () => {
    const findAsociados = (tree: NavigationNode[]): NavigationNode | undefined =>
        tree.flatMap((node) => node.children ?? []).find((node) => node.id === "nav-afiliaciones-asociados");

    it("muestra el ítem Asociados a un rol con read:associates (COMITÉ)", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["read:associates"])));
        const tree = await service.getAuthorizedTree();
        expect(findAsociados(tree)).toBeDefined();
    });

    it("NO muestra el ítem Asociados con solo read:memberships", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["read:memberships"])));
        const tree = await service.getAuthorizedTree();
        expect(findAsociados(tree)).toBeUndefined();
    });

    it("SUPER_ADMIN ve Asociados por manage:all", async () => {
        const service = new NavigationService(new MockAuthProvider(new Set(["manage:all"])));
        const tree = await service.getAuthorizedTree();
        expect(findAsociados(tree)).toBeDefined();
    });
});
