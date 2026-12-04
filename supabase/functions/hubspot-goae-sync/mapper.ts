export const HUBSPOT_GOAE_FORM_ID = "a64c5dab-c1fd-4cb1-bc0c-138710a497bd";

export interface HubSpotSubmissionValue {
  name?: string | null;
  value?: string | null;
}

export interface HubSpotSubmission {
  conversionId: string;
  submittedAt: number;
  pageUrl?: string | null;
  values?: HubSpotSubmissionValue[] | null;
}

export interface CaptureLeadPayload {
  praxis_name: string;
  vorname: string;
  nachname: string;
  email: string;
  plz: string;
  mobilnummer: string;
  abrechnungszentrum: string;
  mp_nummer: null;
  nachricht: string | null;
}

export interface MappedSubmission {
  conversionId: string;
  formId: string;
  submittedAtIso: string;
  pageUrl: string | null;
  email: string | null;
  praxisName: string | null;
  payload: CaptureLeadPayload;
  missingRequiredFields: string[];
}

export function normalizeHubSpotFieldName(rawName: string): string {
  const slashIdx = rawName.lastIndexOf("/");
  return (slashIdx >= 0 ? rawName.slice(slashIdx + 1) : rawName).trim();
}

export function mapHubSpotSubmission(submission: HubSpotSubmission): MappedSubmission {
  const fields = new Map<string, string>();

  for (const entry of submission.values ?? []) {
    if (!entry?.name) continue;
    const key = normalizeHubSpotFieldName(String(entry.name));
    if (!key) continue;
    const trimmed = typeof entry.value === "string" ? entry.value.trim() : String(entry.value ?? "").trim();
    if (!fields.has(key) || (!fields.get(key) && trimmed)) {
      fields.set(key, trimmed);
    }
  }

  const get = (key: string): string => fields.get(key) ?? "";

  const praxisName = get("name") || get("company");
  const vorname = get("firstname");
  const nachname = get("lastname");
  const email = get("email");
  const plz = get("zip");
  const mobilnummer = get("mobilephone") || get("phone") || "";
  const abrechnungszentrum = get("abrechnungszentrum") || "nein";
  const nachrichtRaw = get("message");
  const nachricht = nachrichtRaw.length > 0 ? nachrichtRaw : null;

  const missingRequiredFields: string[] = [];
  if (!praxisName) missingRequiredFields.push("praxis_name");
  if (!vorname) missingRequiredFields.push("vorname");
  if (!nachname) missingRequiredFields.push("nachname");
  if (!email) missingRequiredFields.push("email");
  if (!plz) missingRequiredFields.push("plz");

  const payload: CaptureLeadPayload = {
    praxis_name: praxisName,
    vorname,
    nachname,
    email,
    plz,
    mobilnummer,
    abrechnungszentrum,
    mp_nummer: null,
    nachricht,
  };

  return {
    conversionId: String(submission.conversionId),
    formId: HUBSPOT_GOAE_FORM_ID,
    submittedAtIso: new Date(submission.submittedAt).toISOString(),
    pageUrl: submission.pageUrl ? String(submission.pageUrl).trim() : null,
    email: email || null,
    praxisName: praxisName || null,
    payload,
    missingRequiredFields,
  };
}