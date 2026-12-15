import { AssociatePaymentsPanel } from "@/modules/afiliaciones/portal/Components/AssociatePaymentsPanel";

export default function PaymentsPage() {
  return (
    <div className="w-full space-y-5">
      <header>
        <p className="text-sm font-bold text-[#A67C00]">Mi cuenta</p>
        <h1 className="mt-1 text-3xl font-black tracking-tight text-slate-900">Membresía y pagos</h1>
        <p className="mt-1 text-sm text-slate-500">Consulta tus cuotas actuales y futuras y paga en línea las que ya fueron generadas.</p>
      </header>
      <AssociatePaymentsPanel />
    </div>
  );
}
