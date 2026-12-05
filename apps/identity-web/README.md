# Constancia: demo web de identidad de donantes y fundaciones

App web de la demo KYC/KYB, en español, sobre Stellar testnet. Tiene tres partes, cada una para
un público:

| Ruta | Para quién | Qué hace |
|---|---|---|
| `#/` | Cualquiera | **¿Esta fundación es real?** Lee de la cadena la constancia de una dirección (KYC o KYB, nivel, vencimiento, verificador) y las reglas de su tesorería. Compara un NIT con la huella que guarda el registro, calculada en el navegador. |
| `#/donar` | Donantes | Crea una cuenta de prueba (friendbot), entra con SEP-10, envía el expediente SEP-12 (persona u organización, básico o reforzado con documentos) y, ya verificado, dona XLM a la tesorería de la fundación. Antes de verificarse puede intentar donar y ver el rechazo del contrato (`DonorNotVerified`). |
| `#/revision` | Oficial de cumplimiento | Cola de expedientes, alertas de listas restrictivas, documentos, y las decisiones: aprobar (el verificador firma la constancia en Stellar), rechazar con un mensaje, o revocar. |

La app habla directo con el RPC de Stellar para todo lo que está en la cadena. Con el verificador
(`services/sep12-kyc-server`) habla solo para SEP-10, SEP-12 y la revisión. Los contratos salen
de [`deployments/testnet.json`](../../deployments/testnet.json).

## Correrla

Desde la raíz del repositorio, después de `scripts/demo-identity.sh`, que acredita al verificador
`ll-verifier`:

```bash
scripts/demo-web.sh   # http://localhost:8642, oficiales: demo-oficial y demo-oficial-2
```

El script compila la app y la sirve desde el verificador, que escribe las constancias en
testnet. Para desarrollar con recarga en caliente, deja ese servidor corriendo y en otra terminal
ejecuta `npm run dev` (http://localhost:5173, que pasa la API al puerto 8642).

## Guion de la demo (3 minutos)

1. En `#/`, la constancia de la Fundación Comedor La Esperanza aparece sellada. Escribe su NIT,
   `900123456-8`, y compáralo con la cadena.
2. En `#/donar`, crea la cuenta e intenta donar 1 XLM: el contrato lo rechaza.
3. Llena el formulario con datos de ejemplo y envíalo. Abre `#/revision` en otra pestaña, entra
   como Ana Gómez (`demo-oficial`) y aprueba: el expediente sigue en revisión, porque necesita
   dos oficiales. Pulsa «Entrar como otro oficial», entra como Luis Pérez (`demo-oficial-2`) y
   aprueba: ahora sí se firma la constancia en Stellar. Para ver la alerta de lista restrictiva,
   usa el nombre "Salvatore Mancuso", que está en la Lista Clinton (OFAC SDN). Para ver la
   debida diligencia reforzada, responde «Sí» en «¿Persona expuesta políticamente?»: el
   formulario pasa a verificación reforzada y pide el documento; en la revisión el expediente
   aparece con riesgo alto, enlaces a fuentes oficiales y el registro de quién lo abrió. Con la
   cédula `1000000001`, «Consultar antecedentes» muestra registros en la Policía y la
   Procuraduría; sin token de Verifik, la consulta es simulada y lo dice.
4. De vuelta en `#/donar`, la página avanza sola y muestra tu constancia. Dona 10 XLM y abre la
   transacción en el explorador. En «Tus certificados de donación», abre el certificado: lleva
   tu nombre y cédula, la fundación verificada y la transacción, y se puede imprimir.
5. En `#/revision`, revoca la constancia. En `#/`, pega tu dirección: aparece revocada.

## Notas

- La llave de la cuenta de prueba vive en el `localStorage` del navegador. Es solo para testnet;
  en producción el donante firmaría con su billetera (Freighter, por ejemplo), igual que aquí.
- `npm test` prueba el cálculo del NIT y de su huella. `npm run build` verifica tipos y compila.
