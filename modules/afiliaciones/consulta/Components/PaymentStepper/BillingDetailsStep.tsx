"use client";
import { ApplicationStatusData } from "@/modules/afiliaciones/consulta/Models/ApplicationStatus";
import BillingDataSection from "@/modules/afiliaciones/payments/Components/BillingDataSection";

interface Props {
  data: ApplicationStatusData;
  billingData: {
    tipoDocumento: string;
    numeroDocumento: string;
    razonSocial: string;
    direccionFiscal: string;
    responsable: string;
    emailFacturacion: string;
  };
  setBillingData: React.Dispatch<React.SetStateAction<any>>;
}

export default function BillingDetailsStep({ data, billingData, setBillingData }: Props) {
  return (
    <BillingDataSection
      billingData={billingData}
      setBillingData={setBillingData}
      applicant={{
        documentNumber: data.draftData?.personalInformation?.documentNumber,
        fullName: data.applicantName,
        address: data.draftData?.personalInformation?.address,
      }}
    />
  );
}
