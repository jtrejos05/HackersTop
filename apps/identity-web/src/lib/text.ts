/** Spanish labels for the SEP-9 fields the verifier asks for, and for its messages. */

export const FIELD_LABELS: Record<string, string> = {
  first_name: "Nombres",
  last_name: "Apellidos",
  email_address: "Correo electrónico",
  birth_date: "Fecha de nacimiento",
  address_country_code: "País de residencia",
  id_type: "Tipo de documento",
  id_number: "Número de documento",
  id_country_code: "País que expidió el documento",
  photo_id_front: "Documento, cara frontal",
  photo_id_back: "Documento, reverso",
  photo_proof_residence: "Recibo de servicio público o extracto",
  "organization.name": "Razón social",
  "organization.registration_number": "NIT",
  "organization.address_country_code": "País de registro",
  "organization.registered_address": "Dirección registrada",
  "organization.email": "Correo de contacto",
  "organization.website": "Sitio web",
  stellar_treasury: "Tesorería en Stellar",
  "organization.director_name": "Representante legal",
  "organization.shareholder_name": "Junta directiva",
  beneficial_owners: "Beneficiarios finales",
  funds_origin: "Origen de los fondos",
  funds_origin_detail: "Cuéntanos el origen",
  pep: "¿Persona expuesta políticamente (PEP)?",
  pep_role: "Cargo público y fechas",
  "organization.photo_incorporation_doc": "Certificado de existencia y representación legal",
  "organization.photo_proof_address": "Soporte de la dirección",
};

export const FIELD_HINTS: Record<string, string> = {
  "organization.registration_number": "Con el dígito de verificación, por ejemplo 900123456-8.",
  stellar_treasury:
    "La dirección C… de la tesorería de la fundación. Si tu cuenta la administra, también quedará verificada y los donantes podrán comprobarla.",
  "organization.photo_incorporation_doc": "Expedido por la Cámara de Comercio hace menos de 30 días.",
  photo_proof_residence: "Opcional.",
  beneficial_owners:
    "Quienes tienen el 5 % o más o controlan la fundación (DIAN, Resolución 164 de 2021). Uno por línea: nombre, cédula, porcentaje.",
  pep: "Si ejerces o ejerciste en los últimos años un cargo público de alto nivel, o eres familiar o socio cercano de quien lo hace (Decreto 830 de 2021).",
};

/** Spanish labels of the choices the verifier offers. */
export const CHOICES: Record<string, Record<string, string>> = {
  funds_origin: {
    salary: "Salario",
    fees: "Honorarios",
    business: "Actividad comercial o empresarial",
    savings: "Ahorros",
    pension: "Pensión",
    inheritance: "Herencia",
    asset_sale: "Venta de bienes",
    donations: "Donaciones recibidas",
    international_cooperation: "Cooperación internacional",
    public_funds: "Recursos públicos",
    investments: "Rendimientos de inversiones",
    other: "Otro",
  },
  pep: { no: "No", yes: "Sí" },
};

/** Why the verifier rated a file as it did, in the officer's words. */
export function riskReason(code: string): string {
  const [what, detail] = code.split(":");
  return (
    {
      sanctions_match: "coincide con una lista restrictiva",
      watchlist_match: "coincide con la lista interna del verificador",
      pep: "persona expuesta políticamente",
      high_risk_country: `país de alto riesgo según el GAFI (${detail})`,
      funds_origin_other: "origen de fondos poco común",
      funds_origin_public: "maneja recursos públicos",
    }[what!] ?? code
  );
}

export const RISK_LEVELS: Record<string, string> = { low: "bajo", medium: "medio", high: "alto" };

export const ID_TYPES: Record<string, string> = {
  cedula_ciudadania: "Cédula de ciudadanía",
  cedula_extranjeria: "Cédula de extranjería",
  passport: "Pasaporte",
  national_id: "Documento nacional de otro país",
};

export const COUNTRIES: Record<string, string> = {
  COL: "Colombia",
  VEN: "Venezuela",
  ECU: "Ecuador",
  PER: "Perú",
  MEX: "México",
  ARG: "Argentina",
  CHL: "Chile",
  ESP: "España",
  USA: "Estados Unidos",
};

const ERRORS: [RegExp, string][] = [
  [/between 2 and 120/, "Debe tener entre 2 y 120 caracteres."],
  [/valid email/, "Ese correo no parece válido."],
  [/ISO 3166-1/, "Elige un país de la lista."],
  [/valid date/, "Usa una fecha válida."],
  [/at least 18/, "Para donar tienes que ser mayor de edad."],
  [/6 to 10 digits/, "La cédula tiene entre 6 y 10 dígitos."],
  [/4 to 20 letters/, "Usa entre 4 y 20 letras o números."],
  [/valid NIT/, "Ese NIT no es válido: revisa el número y el dígito de verificación."],
  [/registration number/, "Ese número de registro no es válido."],
  [/contract id|C\.\.\./i, "Debe ser la dirección de un contrato (empieza por C)."],
  [/https?|website|URL/i, "Usa una dirección web completa, por ejemplo https://fundacion.org."],
  [/Describe the origin/, "Cuéntanos de dónde vienen los fondos."],
  [/public office/, "Escribe el cargo y las fechas."],
  [/name, id number, percentage/, "Escribe cada beneficiario así: nombre, cédula, porcentaje."],
  [/more than 100/, "Los porcentajes suman más de 100."],
  [/between 0 and 100/, "Cada porcentaje debe estar entre 0 y 100."],
  [/at least one beneficial owner/, "Escribe al menos un beneficiario final."],
  [/Use one of/, "Elige una opción de la lista."],
];

export function fieldError(message: string): string {
  return ERRORS.find(([re]) => re.test(message))?.[1] ?? message;
}

/** Messages of the verifier's API, in the app's language. */
export function apiMessage(message: string): string {
  if (/not an admin of stellar_treasury/.test(message)) {
    return "Tu cuenta no administra esa tesorería, así que no podemos verificarla a tu nombre. Quita ese campo o usa la cuenta de un administrador.";
  }
  if (/not PROCESSING/.test(message)) return "Ese expediente ya fue decidido.";
  if (/different officer/.test(message)) {
    return "Ya aprobaste este expediente. La segunda aprobación tiene que darla otro oficial.";
  }
  if (/in progress/.test(message)) return "Otro oficial está decidiendo este expediente en este momento.";
  if (/Officer token/.test(message)) return "Ese token de oficial no es válido.";
  return message;
}

export const CONTRACT_ERRORS: Record<number, { title: string; body: string }> = {
  17: {
    title: "La fundación no aceptó la donación",
    body: "Su tesorería solo recibe dinero de donantes verificados, y tu cuenta todavía no lo está. Lo decidió el contrato en la cadena, no una persona.",
  },
  19: {
    title: "Ese pago no salió",
    body: "La tesorería solo paga a proveedores verificados.",
  },
};

export function levelName(level?: number): string {
  return level === 2 ? "reforzado" : level === 1 ? "básico" : "sin nivel";
}

export function dateEs(secs?: number): string {
  if (!secs) return "";
  return new Date(secs * 1000).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" });
}

export function shortAddr(a: string): string {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}
