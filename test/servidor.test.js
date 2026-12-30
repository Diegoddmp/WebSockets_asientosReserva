const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: conectar } = require('socket.io-client');
const { crearServidor } = require('../server');

const CLAVE = 'clave-solo-para-pruebas';
let app, url, clientes;

async function iniciar(opciones) {
    app = crearServidor({ adminToken: CLAVE, ...opciones });
    app.server.listen(0);
    await once(app.server, 'listening');
    url = `http://localhost:${app.server.address().port}`;
}

function cliente(canal = '', token) {
    const c = conectar(url + canal, { auth: { token }, forceNew: true, reconnection: false });
    clientes.push(c);
    return c;
}

// Esperar un evento, con límite para que una prueba nunca quede colgada
const evento = (c, nombre) =>
    once(c, nombre, { signal: AbortSignal.timeout(2000) }).then(([dato]) => dato);

async function comprar(c, asiento) {
    c.emit('register', 'Ana');
    let espera = evento(c, 'reserve');
    c.emit('reserve', asiento);
    await espera;
    espera = evento(c, 'buy');
    c.emit('buy', [asiento]);
    return espera;
}

beforeEach(async () => { clientes = []; await iniciar(); });
afterEach(async () => {
    clientes.forEach(c => c.disconnect());
    await app.io.close();
});

test('dos personas no pueden reservar el mismo asiento', async () => {
    const ana = cliente(), luis = cliente();
    await Promise.all([evento(ana, 'init'), evento(luis, 'init')]);
    ana.emit('register', 'Ana');
    luis.emit('register', 'Luis');

    const aviso = evento(luis, 'reserve');
    ana.emit('reserve', 'A1');
    await aviso;

    const rechazo = evento(luis, 'reservationError');
    luis.emit('reserve', 'A1');
    assert.equal((await rechazo).seatId, 'A1');
});

test('la reserva se libera sola al vencer', async () => {
    await app.io.close();
    await iniciar({ tiempoReserva: 50 });
    const ana = cliente();
    await evento(ana, 'init');
    ana.emit('register', 'Ana');
    const libre = evento(ana, 'release');
    ana.emit('reserve', 'B2');
    assert.equal(await libre, 'B2');
});

test('el público no recibe el nombre de los compradores', async () => {
    const ana = cliente();
    await evento(ana, 'init');
    const compra = await comprar(ana, 'A1');
    assert.deepEqual(compra, { seatId: 'A1' });

    const estado = await evento(cliente(), 'init');
    assert.equal(estado.A1.status, 'sold');
    assert.ok(!JSON.stringify(estado).includes('Ana'));
});

test('un visitante no puede resetear las ventas', async () => {
    const ana = cliente();
    await evento(ana, 'init');
    await comprar(ana, 'A1');
    ana.emit('adminReset');
    ana.emit('adminReleaseAll');

    const estado = await evento(cliente(), 'init');
    assert.equal(estado.A1.status, 'sold');
});

test('el panel rechaza conexiones sin clave o con clave incorrecta', async () => {
    for (const token of [undefined, '', 'otra', { a: 1 }]) {
        const error = await evento(cliente('/admin', token), 'connect_error');
        assert.match(error.message, /incorrecta/);
    }
});

test('el panel se bloquea tras 5 intentos fallidos', async () => {
    for (let i = 0; i < 5; i++) {
        await evento(cliente('/admin', 'mala'), 'connect_error');
    }
    const error = await evento(cliente('/admin', CLAVE), 'connect_error');
    assert.match(error.message, /Demasiados intentos/);
});

test('sin ADMIN_TOKEN configurado el panel queda cerrado', async () => {
    await app.io.close();
    await iniciar({ adminToken: '' });
    await evento(cliente('/admin', ''), 'connect_error');
});

test('el administrador con la clave correcta puede resetear', async () => {
    const ana = cliente();
    await evento(ana, 'init');
    await comprar(ana, 'A1');

    const admin = cliente('/admin', CLAVE);
    const estado = await evento(admin, 'adminState');
    assert.equal(estado.A1.user, 'Ana');

    const nuevo = evento(ana, 'init');
    admin.emit('adminReset');
    assert.equal((await nuevo).A1.status, 'available');
});
