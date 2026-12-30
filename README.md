# Reserva de asientos en tiempo real

Aplicación web para reservar asientos de cine. Cuando alguien reserva, libera o compra un asiento, todas las pantallas conectadas se actualizan al instante, sin recargar.

![Pantalla de reserva](docs/reserva.png)

## Qué hace

- **Sincronización en vivo** de 30 asientos entre todos los clientes conectados.
- **Reserva temporal de 60 segundos:** si no se confirma la compra, el asiento se libera solo.
- **Sin doble reserva:** el servidor valida cada acción; dos personas no pueden tomar el mismo asiento.
- **Panel de administrador** protegido con clave, para ver el estado, liberar reservas o reiniciar la sala.

![Panel de administrador](docs/panel.png)

## Tecnologías

Node.js, Express 5, Socket.IO 4, JavaScript, HTML y CSS. Pruebas con `node:test`.

## Cómo ejecutarlo

Necesitas Node.js 22.9 o superior.

```bash
git clone https://github.com/Diegoddmp/WebSockets_asientosReserva.git
cd WebSockets_asientosReserva
npm install
```

Copia `.env.example` como `.env` y escribe tu clave en `ADMIN_TOKEN`. Luego:

```bash
npm start
```

- Reservas: http://localhost:4000
- Panel: http://localhost:4000/admin.html

Para ver la sincronización, abre la página de reservas en dos ventanas.

## Pruebas

```bash
npm test
```

Ocho pruebas automáticas cubren la doble reserva, el vencimiento, la privacidad y el acceso al panel.

## Seguridad

La primera versión tenía dos fallas, relacionadas con la categoría *Broken Access Control* de OWASP Top 10:

| Falla | Riesgo | Corrección |
|---|---|---|
| Las acciones de administrador aceptaban a cualquier cliente conectado | Un visitante podía borrar todas las ventas | Canal `/admin` separado, que exige una clave antes de aceptar la conexión |
| El servidor enviaba a todos el nombre de cada comprador | Exposición de datos personales | El público solo recibe el estado y el precio; los nombres llegan solo al panel |

Medidas adicionales:

- La clave se lee de una variable de entorno y no está en el código. Si falta, el panel queda cerrado.
- La comparación de la clave se hace en tiempo constante.
- Tras 5 intentos fallidos, la IP debe esperar un minuto.

## Limitaciones

- Los asientos se guardan en memoria: se pierden al reiniciar el servidor.
- El panel usa una clave compartida, no cuentas de usuario.
- En producción debe publicarse con HTTPS, para que la clave viaje cifrada.
- Detrás de un proxy, el límite de intentos necesitaría leer la IP real del cliente.

## Autoría

Desarrollado por Diego Mosquera como proyecto académico sobre WebSockets. Las mejoras de seguridad, las pruebas y la documentación se hicieron con apoyo de IA.
