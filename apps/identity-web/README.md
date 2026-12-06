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

## Guion del video (3 minutos)

Lo principal es el proceso: primero la fundación (KYB), después el donante (KYC), al final el
resultado. Dos pestañas: https://constancia.rodion.com.co/#/donar y
https://constancia.rodion.com.co/#/revision.

| Tiempo | Enlace | Qué hacer |
|---|---|---|
| 0:00–0:10 | — | El reto: ¿cómo sabe la fundación quién le dona, y el donante que la fundación es real? |
| 0:10–0:50 | [Donar](https://constancia.rodion.com.co/#/donar) | **KYB.** «Crear cuenta». En «¿Quién dona?», «Una fundación o empresa (KYB)». «Usar datos de ejemplo» (NIT con dígito de verificación, representante, beneficiarios finales). Autorizar y enviar. |
| 0:50–1:20 | [Revisión](https://constancia.rodion.com.co/#/revision) | Entrar con `demo-oficial`: expediente de la fundación, listas OFAC y ONU, riesgo. Aprobar: sigue en revisión. «Entrar como otro oficial», `demo-oficial-2`, aprobar: KYB en Stellar. |
| 1:20–1:35 | [Donar](https://constancia.rodion.com.co/#/donar) | **KYC.** «Usar otra cuenta», «Crear cuenta». «Intentar donar 1 XLM»: el contrato lo rechaza. |
| 1:35–1:55 | [Donar](https://constancia.rodion.com.co/#/donar) | «Una persona (KYC)», «Usar datos de ejemplo», autorizar y enviar. |
| 1:55–2:20 | [Revisión](https://constancia.rodion.com.co/#/revision) | Los dos oficiales aprueban al donante. Abrir «Accesos»: quién vio el expediente y «Anclado en Stellar». |
| 2:20–2:45 | [Donar](https://constancia.rodion.com.co/#/donar) | Avanza sola. Donar 10 XLM, abrir la transacción, abrir el certificado. |
| 2:45–3:00 | [Comprobar la fundación](https://constancia.rodion.com.co/?d=fundacion.rodion.com.co#/) | **Resultado.** La fundación sale verificada, su dominio confirmado en cadena y su NIT coincide. |

Si sobra tiempo: el nombre «Salvatore Mancuso» dispara la alerta de Lista Clinton, y «¿PEP?» en
«Sí» pide verificación reforzada.

## Notas

- La llave de la cuenta de prueba vive en el `localStorage` del navegador. Es solo para testnet;
  en producción el donante firmaría con su billetera (Freighter, por ejemplo), igual que aquí.
- `npm test` prueba el cálculo del NIT y de su huella. `npm run build` verifica tipos y compila.
