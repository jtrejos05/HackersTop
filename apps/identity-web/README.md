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

## Notas

- La llave de la cuenta de prueba vive en el `localStorage` del navegador. Es solo para testnet;
  en producción el donante firmaría con su billetera (Freighter, por ejemplo), igual que aquí.
- `npm test` prueba el cálculo del NIT y de su huella. `npm run build` verifica tipos y compila.
