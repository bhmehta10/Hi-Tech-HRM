import { prisma } from "./db";

/** The company details for slips; created with defaults the first time it is read. */
export async function companyProfile() {
  return (await prisma.companyProfile.findUnique({ where: { id: 1 } })) ?? (await prisma.companyProfile.create({ data: { id: 1 } }));
}

export const COMPANY_FIELDS = [
  { key: "name", label: "Company name", required: true },
  { key: "address", label: "Address (as it should print)", multiline: true },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "website", label: "Website" },
  { key: "cin", label: "CIN" },
  { key: "gstin", label: "GSTIN" },
  { key: "pan", label: "Company PAN" },
  { key: "tan", label: "TAN" },
  { key: "pfCode", label: "PF establishment code" },
  { key: "esiCode", label: "ESI employer code" },
  { key: "ptrc", label: "Professional tax (PTRC) no." },
  { key: "signatoryName", label: "Signatory name" },
  { key: "signatoryTitle", label: "Signatory title", placeholder: "e.g. Director" },
] as const;
