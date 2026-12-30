
const express = require('express');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const socketIO = require('socket.io');

const MAX_INTENTOS = 5;            // Intentos fallidos permitidos por IP
const VENTANA_INTENTOS = 60000;    // ...en este tiempo (ms)

// Comparar claves en tiempo constante: el tiempo de respuesta no revela
// cuántos caracteres son correctos
function clavesIguales(recibida, esperada) {
    const hash = (texto) => crypto.createHash('sha256').update(texto).digest();
    return crypto.timingSafeEqual(hash(recibida), hash(esperada));
}

function crearServidor({ adminToken = '', tiempoReserva = 60000 } = {}) {

const app = express();
const server = http.createServer(app);
const io = socketIO(server);

// Canal exclusivo del administrador, separado del canal público
const adminIO = io.of('/admin');

// Servir archivos estáticos
app.use(express.static(path.join(__dirname, 'public')));

// Estado global de los asientos
const seats = {};
const precios = { A: 6, B: 5, C: 4 };

// Crear los 30 asientos
['A', 'B', 'C'].forEach(row => {
    for (let i = 1; i <= 10; i++) {
        seats[`${row}${i}`] = {
            status: 'available',
            user: '',
            ownerId: null,
            expireAt: 0,
            price: precios[row]
        };
    }
});

// Lo que ve el público: sin el nombre de quien reservó o compró
function vistaPublica() {
    return Object.fromEntries(
        Object.entries(seats).map(([id, { status, ownerId, expireAt, price }]) =>
            [id, { status, ownerId, expireAt, price }])
    );
}

// Actualizar el panel de administrador (solo lo recibe el canal /admin)
function updateAdmin() {
    adminIO.emit('adminState', seats);
}

// Liberar un asiento
function liberarAsiento(seatId) {
    const seat = seats[seatId];

    if (!seat) return;

    seats[seatId] = {
        status: 'available',
        user: '',
        ownerId: null,
        expireAt: 0,
        price: seat.price
    };

    io.emit('release', seatId);

    // Actualizar administrador
    updateAdmin();
}

// Conexiones WebSocket
io.on('connection', (socket) => {

    console.log('Usuario conectado:', socket.id);

    // Enviar estado inicial
    socket.emit('init', vistaPublica());

    // Registrar usuario
    socket.on('register', (username) => {
        if (typeof username === 'string') {
            socket.username = username.trim().slice(0, 50);
        }
    });

    // Reservar asiento
    socket.on('reserve', (seatId) => {

        const seat = seats[seatId];

        if (!seat || !socket.username ||
            seat.status !== 'available') {

            socket.emit('reservationError', {
                seatId,
                message: 'Asiento no disponible'
            });

            return;
        }

        seat.status = 'reserved';
        seat.user = socket.username;
        seat.ownerId = socket.id;
        seat.expireAt = Date.now() + tiempoReserva;

        const expireAt = seat.expireAt;

        // Notificar a todos los clientes
        io.emit('reserve', {
            seatId,
            ownerId: socket.id,
            expireAt
        });

        // Actualizar administrador en tiempo real
        updateAdmin();

        // Liberación automática al vencer la reserva
        setTimeout(() => {

            const actual = seats[seatId];

            if (actual.status === 'reserved' &&
                actual.expireAt === expireAt &&
                Date.now() >= expireAt) {

                liberarAsiento(seatId);
            }

        }, tiempoReserva).unref();
    });

    // Liberar un asiento manualmente
    socket.on('release', (seatId) => {

        const seat = seats[seatId];

        if (seat &&
            seat.status === 'reserved' &&
            seat.ownerId === socket.id) {

            liberarAsiento(seatId);
        }
    });

    // Confirmar compra
    socket.on('buy', (seatIds) => {

        if (!Array.isArray(seatIds) || !socket.username) {
            return;
        }

        const ids = [...new Set(seatIds)];

        // Validar que los asientos pertenezcan al usuario
        const validos = ids.length > 0 && ids.every(id => {

            const seat = seats[id];

            return seat &&
                seat.status === 'reserved' &&
                seat.ownerId === socket.id &&
                seat.expireAt > Date.now();
        });

        if (!validos) {

            socket.emit(
                'purchaseError',
                'No se pudo confirmar la compra'
            );

            return;
        }

        // Marcar asientos como vendidos
        ids.forEach(seatId => {

            const seat = seats[seatId];

            seat.status = 'sold';
            seat.expireAt = 0;
            seat.ownerId = null;

            io.emit('buy', { seatId });
        });

        // Actualizar administrador después de comprar
        updateAdmin();

        console.log(
            `${socket.username} compró: ${ids.join(', ')}`
        );
    });

    // Desconexión de clientes
    socket.on('disconnect', () => {

        Object.keys(seats).forEach(seatId => {

            const seat = seats[seatId];

            if (seat.status === 'reserved' &&
                seat.ownerId === socket.id) {

                liberarAsiento(seatId);
            }
        });

        console.log('Usuario desconectado:', socket.id);
    });
});

// Intentos fallidos de acceso al panel, por IP
const intentos = new Map();

// Control de acceso: se ejecuta antes de aceptar una conexión en /admin
adminIO.use((socket, next) => {

    const ip = socket.handshake.address;
    const ahora = Date.now();

    let registro = intentos.get(ip);

    if (!registro || ahora >= registro.hasta) {
        registro = { fallos: 0, hasta: ahora + VENTANA_INTENTOS };
    }

    if (registro.fallos >= MAX_INTENTOS) {
        return next(new Error('Demasiados intentos. Espere un minuto'));
    }

    const token = socket.handshake.auth.token;

    // Sin ADMIN_TOKEN configurado, el panel queda cerrado
    if (!adminToken || typeof token !== 'string' ||
        !clavesIguales(token, adminToken)) {

        registro.fallos++;
        intentos.set(ip, registro);
        console.warn('Acceso al panel rechazado desde', ip);

        return next(new Error('Clave de administrador incorrecta'));
    }

    intentos.delete(ip);
    next();
});

adminIO.on('connection', (socket) => {

    // Enviar estado inicial al administrador
    socket.emit('adminState', seats);

    // ADMINISTRADOR: Liberar todas las reservas
    socket.on('adminReleaseAll', () => {

        Object.keys(seats).forEach(seatId => {

            if (seats[seatId].status === 'reserved') {
                liberarAsiento(seatId);
            }

        });

        updateAdmin();

        console.log('Administrador liberó las reservas');
    });

    // ADMINISTRADOR: Resetear todos los asientos
    socket.on('adminReset', () => {

        Object.keys(seats).forEach(seatId => {

            const price = seats[seatId].price;

            seats[seatId] = {
                status: 'available',
                user: '',
                ownerId: null,
                expireAt: 0,
                price: price
            };
        });

        // Notificar a todos los clientes
        io.emit('init', vistaPublica());

        // Actualizar administrador
        updateAdmin();

        console.log('Administrador reseteó los asientos');
    });
});

return { server, io };
}

// Iniciar servidor
if (require.main === module) {
    const PORT = process.env.PORT || 4000;
    const adminToken = process.env.ADMIN_TOKEN || '';

    if (!adminToken) {
        console.warn('ADMIN_TOKEN no está configurado: el panel de administrador queda cerrado');
    }

    crearServidor({ adminToken }).server.listen(PORT, () => {
        console.log(`Servidor activo en http://localhost:${PORT}`);
    });
}

module.exports = { crearServidor };
