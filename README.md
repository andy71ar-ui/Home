# Control del hogar

El sitio de uso habitual es https://control-hogar-andy71ar.web.app/, publicado en Firebase. Esta carpeta contiene su código y también permite ejecutarlo localmente.

## Reportes

- Elegí el mes en la parte superior para compararlo con el siguiente. Cada barra muestra el importe y su porcentaje del total de ese mes. Se consultan pesos y dólares por separado.
- La vista inicial **Por rubro de compra** suma los gastos en efectivo, los de cuentas y los consumos de tarjeta de cada rubro por mes de resumen. Los pagos de compras por transferencia registrados como gastos se incluyen en **Cuentas**. Los movimientos entre cuentas propias se excluyen.
- Elegí un rubro en el filtro o en el gráfico para comparar los ítems de ambos meses y ver cuánto corresponde a cada medio de pago. Con **Supermercado** podés consultar cada comercio. Usá **Ver todos los rubros** para volver.
- En **Por fecha de compra**, las compras con tarjeta en un pago se cuentan por fecha. Si no tienen fecha, se usa el mes anterior al resumen. Cada cuota se mantiene en el mes de su propio resumen. Esta vista toma solo consumos detallados de la tarjeta y excluye los pagos del resumen y saldos trasladados.
- En **Agrupadas** se ve el total original de los resúmenes, lo pagado, lo pendiente, lo que pasó al siguiente y el total del mes siguiente con el saldo trasladado incluido. Seleccioná **Tarjetas** para ver el desglose por tarjeta. Al elegir otro rubro se activa **Por rubro de compra** para incluir los consumos de tarjeta.
- En las vistas por resumen, el saldo trasladado se cuenta el mes siguiente. Si falta el resumen se toman los consumos registrados y saldos trasladados, o lo pagado si es mayor. En **Por rubro de compra** lo que falta identificar queda en **Tarjetas sin detalle**. Cuando los consumos superan el resumen se conserva el importe confirmado sin repartirlo.
- Los demás gastos se cuentan por fecha, las facturas por vencimiento y los préstamos por mes de cuota. Los pagos del mismo servicio y período cubren la factura total o parcialmente. Los pagos de cuotas y resúmenes no se suman dos veces.

## Cálculo

- El disponible suma los saldos de las cuentas al cierre del mes elegido. Para un mes futuro se proyecta con los movimientos ya cargados. Pesos y dólares se consultan por separado.
- La lista incluye solo los pagos pendientes del mes elegido arriba. Se usa el vencimiento de cada factura, cuota o tarjeta. Sin fecha, se toma el mes de la cuota o del resumen. Los consumos del próximo resumen y los saldos trasladados a ese período se ven recién al cambiar de mes.
- Tildá pagos en orden de prioridad. La pantalla indica cuánto elegiste, cuánto te queda o te falta y para qué otros pagos alcanza. **Marcar todos** conserva las prioridades existentes y agrega el resto por vencimiento.
- Es una simulación. No registra pagos ni cambia los saldos. Al cambiar de pantalla, mes o moneda se reinicia la selección.

## Control mensual de lugares y servicios

- **Lugares y servicios** muestra todos los lugares guardados cada mes, incluso cuando no hay factura ni vencimiento cargado. **Pagado** aparece en verde y **No pagado** en rojo.
- Se reconocen gastos vinculados y facturas pagadas del período. Si hay una factura pendiente con importe conocido, un gasto parcial no confirma por sí solo el pago completo.
- **Marcar pagado** confirma únicamente el control de ese mes, sin crear un gasto ni cambiar saldos. La marca se guarda en Firebase y en los respaldos, por lugar y mes.
- **Registrar pago** permite elegir **Mes que estás pagando** para asociar un pago atrasado al período correcto, conservando su fecha real.
- Con **Tipo: Gasto → Medio de pago: Tarjeta de crédito**, se eligen la tarjeta y el mes del resumen sin cuenta de origen. El servicio figura pagado y el importe se guarda una sola vez como consumo de la tarjeta; el saldo bancario se descuenta cuando se registra el pago del resumen.
- El selector de mes y los botones de mes anterior/siguiente permiten consultar el historial.

## Exportar consumos de tarjeta

En **Tarjetas → Ver todos los consumos**, el botón **Excel** descarga los consumos de esa tarjeta y del mes del resumen que estás viendo. Conserva el orden de la lista y deja vacías las fechas y cuotas sin cargar. Si hay pesos y dólares, se genera una hoja por moneda. Cada importe corresponde a la cuota que figura en ese resumen.

El navegador genera el archivo localmente con ExcelJS 4.4.0. La distribución para navegador y su licencia MIT están en `public/vendor`.

## Dólares

- **Resumen dólares** muestra por separado las cuentas de Banco Nación, Santander e ICBC. Desde cada cuenta se puede editar el saldo inicial en USD.
- **Movimientos dólares** permite registrar ingresos, gastos, transferencias entre cuentas en USD y pagos de tarjeta.
- En **Tarjetas**, **Registrar pago en dólares** descuenta únicamente los USD pendientes del resumen elegido y de la cuenta de origen. Admite pagos parciales o totales; la parte en pesos se registra por separado.
- En **Tarjetas → Resumen actual**, podés cargar el **Descuento de impuesto en pesos** de ese resumen. Ingresá el importe exacto o dejá el campo vacío para quitarlo. El descuento reduce el saldo en pesos, conserva el total original y no cuenta como pago. Los dólares se mantienen aparte.
- Los saldos en dólares cargados con la versión anterior se trasladan una sola vez a las cuentas en USD. Los movimientos antiguos sin moneda se siguen considerando en pesos.

## Iniciar

Doble clic en:
 
```text
iniciar-control-hogar.bat
```

O desde PowerShell:

```powershell
node server.js
```

Luego abrir:

```text
http://localhost:3101
```

## Datos

La app guarda los datos cifrados en el navegador, igual que el sitio original. Para llevar los datos a otra PC, usá dentro de la app:

```text
Configuración -> Descargar respaldo
```

En la otra PC:

```text
Configuración -> Importar respaldo
```

El respaldo queda cifrado con la contraseña que uses en la app.

## Funciones incluidas

- Resumen mensual.
- Movimientos.
- Cuentas, bancos y billeteras.
- Tarjetas y consumos futuros.
- Vencimientos.
- Préstamos.
- Lectura de documentos PDF con PDF.js local.
- Rubros de gastos e ingresos, y lugares/servicios.
- Cambio de contraseña.
- Respaldo cifrado.
- Uso offline mediante service worker.

## Modo nube con Firebase

La app puede seguir funcionando localmente como hasta ahora. Para activar sincronización en la nube:

1. Crear un proyecto en Firebase.
2. Activar Authentication con Email/Password.
3. Crear una base Cloud Firestore.
4. Copiar la configuración de la app web en `public/firebase-config.js` y cambiar `enabled` a `true`.
5. Publicar Hosting y reglas de Firestore:

```powershell
firebase deploy --only hosting,firestore:rules
```

Los datos se guardan por usuario en Firestore bajo `users/{uid}/...`. Las reglas de `firestore.rules` permiten que cada usuario autenticado lea y escriba solamente sus propios datos.

Desde Configuración -> Descargar respaldo, también en modo nube se baja un JSON cifrado. Ese respaldo puede importarse luego en la misma cuenta o en una instalación local.

## Notas

- No depende del hosting de ChatGPT.
- Los archivos `app.js`, `styles.css`, `sw.js` y PDF.js están dentro de `public`.
- El servidor local solo entrega archivos; no sube datos a internet.
