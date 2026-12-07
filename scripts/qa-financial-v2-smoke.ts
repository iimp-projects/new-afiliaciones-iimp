import "dotenv/config";
import { config } from "dotenv";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";

config({ path: ".env.local", override: true });

const code = process.argv[2] ?? "00205";

async function main() {
  const client = new AssociatesApiClient();
  const state = await client.getFinancialQuotaStateBySocCod(code);
  if (state.status !== true) {
    throw new Error(`SIE v2 no encontro el socio ${code}: ${state.message}`);
  }
  const counts: Record<string, number> = {};
  for (const quota of state.cuotas) counts[quota.estadoFinanciero] = (counts[quota.estadoFinanciero] ?? 0) + 1;
  console.log(JSON.stringify({
    status: state.status,
    orgCod: state.orgCod,
    socCod: state.socCod,
    estadoAsociado: state.estadoAsociado,
    versionContrato: state.versionContrato,
    fechaConsulta: state.fechaConsulta,
    total: state.cuotas.length,
    counts,
    inconsistentes: state.cuotas.filter((quota) => quota.saldoConsistente === false).length,
    sinPeriodo: state.cuotas.filter((quota) => quota.periodoInicio == null && quota.periodoFin == null).length,
    sample: state.cuotas.slice(0, 5).map((quota) => ({
      socPagIte: quota.socPagIte,
      tipoLineaOriginal: quota.tipoLineaOriginal,
      numeroCuotaFuncional: quota.numeroCuotaFuncional,
      importeOriginal: quota.importeOriginal,
      importeAbonado: quota.importeAbonado,
      saldoPendiente: quota.saldoPendiente,
      monedaNormalizada: quota.monedaNormalizada,
      estadoFinanciero: quota.estadoFinanciero,
      estadoContable: quota.estadoContable,
      periodoInicio: quota.periodoInicio,
      periodoFin: quota.periodoFin,
      documentoTipo: quota.documentoTipo,
      documentoSerie: quota.documentoSerie,
      documentoNumero: quota.documentoNumero,
      indicadores: quota.indicadoresCalidadFinanciera,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error("[qa-financial-v2-smoke] Fallo la consulta v2.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
});
