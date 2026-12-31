// pedidos.js — pestañas "Bajo pedido" y "Bodegas". Usa los helpers de
// index.html (money, esc, fmtDate, todayISO, guardar, showConfirm...).

let pedidos = [];
let bodegas = [];
let pedPagos = [];
let pedFiltro = { bodega: '', texto: '', desde: '', hasta: '', resta: '', envio: '' };
const NUEVA = '__nueva__';
const pedSel = new Set();   // ids marcados para la edición masiva
const CATEGORIA_GASTO_PEDIDOS = 'Bajo pedido';

async function cargarPedidosDatos() {
  const d = await Api.cargarPedidos();
  pedidos = d.pedidos; bodegas = d.bodegas; pedPagos = d.pagos;
  try { telClientes = {}; (await Api.telefonosClientes()).forEach(t => { telClientes[t.cliente.trim().toLowerCase()] = t.telefono; }); } catch (e) {}
}

// Teléfonos (WhatsApp) por cliente: nombre en minúscula → teléfono.
let telClientes = {};
const telDe = (cliente) => telClientes[String(cliente || '').trim().toLowerCase()] || '';
// Número listo para wa.me: solo dígitos; si son 10 y empiezan por 3 (celular colombiano) se le antepone 57.
function telWa(t) {
  const d = String(t || '').replace(/\D/g, '');
  return d.length === 10 && d[0] === '3' ? '57' + d : d;
}
async function guardarTelCliente(cliente, tel) {
  const c = String(cliente || '').trim();
  if (!c || c.includes(' / ')) return;           // varios clientes juntos: no se guarda
  await Api.guardarTelefono(c, tel);
  if (tel.trim()) telClientes[c.toLowerCase()] = tel.trim(); else delete telClientes[c.toLowerCase()];
}
function editarTelefonoCliente(cliente) {
  document.getElementById('modalRoot').innerHTML = `
    <div class="modal-overlay"><div class="modal">
      <h3>WhatsApp de ${esc(cliente)}</h3>
      <div class="modal-row"><label>Teléfono (con o sin 57)</label><input type="tel" id="telEd" value="${esc(telDe(cliente))}" placeholder="Ej: 3001234567"></div>
      <div class="modal-actions"><button type="button" class="btn secondary" onclick="closeModal()">Cancelar</button><button type="button" class="btn" id="telOk">Guardar</button></div>
    </div></div>`;
  document.getElementById('telOk').onclick = async () => {
    try { await guardarTelCliente(cliente, document.getElementById('telEd').value); closeModal(); renderAll(); showToast('Teléfono guardado.'); } catch (e) { showToast(e.message); }
  };
}

// Cancelado y "sobrante" (par que no le quedó al cliente) no cuentan como venta.
function pedActivo(p) { return p.estado !== 'cancelado' && p.estado !== 'sobrante'; }
function pedResta(p) { return pedActivo(p) ? Math.max(p.venta - p.pagado, 0) : 0; }
function pedGanancia(p) { return pedActivo(p) ? p.venta - p.costo - p.envio : 0; }

function opcionesBodega(sel) {
  const act = bodegas.filter(b => b.activa);
  const fr = act.filter(b => b.frecuente), otras = act.filter(b => !b.frecuente);
  const o = (b) => `<option value="${b.id}" ${String(sel) === String(b.id) ? 'selected' : ''}>${esc(b.nombre)}</option>`;
  return `<option value="">— elegir —</option>${fr.map(o).join('')}${otras.length ? `<optgroup label="Otras">${otras.map(o).join('')}</optgroup>` : ''}<option value="${NUEVA}">➕ Otra bodega (agregar nueva)…</option>`;
}

// Desplegables de talla (EUR 36 a 44) y unidades (1 a 10). Si un pedido ya
// trae un valor fuera de esa lista (p. ej. importado del Excel), se agrega
// como opción para no perderlo al editar.
const TALLAS = Array.from({ length: 9 }, (_, i) => 'EUR ' + (36 + i));
const UNIDADES = Array.from({ length: 10 }, (_, i) => i + 1);

function opcionesTalla(sel) {
  const actual = String(sel || '').trim();
  const lista = actual && !TALLAS.includes(actual) ? [actual, ...TALLAS] : TALLAS;
  return `<option value="">— elegir —</option>${lista.map(t => `<option value="${esc(t)}" ${t === actual ? 'selected' : ''}>${esc(t)}</option>`).join('')}`;
}

function opcionesUnidades(sel) {
  const actual = Number(sel) || 1;
  const lista = UNIDADES.includes(actual) ? UNIDADES : [...UNIDADES, actual].sort((a, b) => a - b);
  return lista.map(n => `<option value="${n}" ${n === actual ? 'selected' : ''}>${n}</option>`).join('');
}

// Pedidos dentro del rango de fechas (lo usa la pestaña Resumen ventas).
function pedEnRango() {
  return pedidos.filter(p => p.estado !== 'sobrante' &&
    (!pedFiltro.desde || p.fecha >= pedFiltro.desde) && (!pedFiltro.hasta || p.fecha <= pedFiltro.hasta));
}
function pedGastosRango() {
  return gastos.filter(g => g.categoria === CATEGORIA_GASTO_PEDIDOS &&
    (!pedFiltro.desde || g.fecha >= pedFiltro.desde) && (!pedFiltro.hasta || g.fecha <= pedFiltro.hasta))
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
}

function renderResumenPedidos() {
  const el = document.getElementById('tab-resumenpedidos');
  if (!el) return;
  const lista = pedEnRango();
  const activos = lista.filter(pedActivo);
  const totalGastos = pedGastosRango().reduce((t, g) => t + (Number(g.monto) || 0), 0);
  const porCobrar = activos.reduce((s, p) => s + pedResta(p), 0);
  const ganancia = activos.reduce((s, p) => s + pedGanancia(p), 0);
  const suma = (f) => activos.reduce((t, p) => t + f(p), 0);
  const etiqueta = pedFiltro.desde || pedFiltro.hasta
    ? `Del ${pedFiltro.desde ? fmtDate(pedFiltro.desde) : 'inicio'} al ${pedFiltro.hasta ? fmtDate(pedFiltro.hasta) : 'hoy'}`
    : 'Todo el tiempo';
  el.innerHTML = `
    <div class="panel">
      <div class="grid-form">
        <div><label>Desde</label><input type="date" id="pfDesde" value="${pedFiltro.desde}"></div>
        <div><label>Hasta</label><input type="date" id="pfHasta" value="${pedFiltro.hasta}"></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">
          <button class="btn small secondary" onclick="rangoPedidos('mes')">Este mes</button>
          <button class="btn small secondary" onclick="rangoPedidos('mespasado')">Mes pasado</button>
          <button class="btn small secondary" onclick="rangoPedidos('anio')">Este año</button>
          <button class="btn small secondary" onclick="rangoPedidos('todo')">Todo</button>
        </div>
      </div>
      <p class="muted" style="margin:8px 0 0">Resumen: <strong>${etiqueta}</strong> · ${lista.length} pedidos</p>
    </div>
    <div class="grid-cards">
      <div class="stat"><div class="label">Unidades</div><div class="value">${suma(p => p.unidades)}</div></div>
      <div class="stat"><div class="label">Ventas</div><div class="value">${money(suma(p => p.venta))}</div></div>
      <div class="stat"><div class="label">Costo</div><div class="value">${money(suma(p => p.costo))}</div></div>
      <div class="stat"><div class="label">Envíos</div><div class="value">${money(suma(p => p.envio))}</div></div>
      <div class="stat"><div class="label">Ganancia</div><div class="value">${money(ganancia)}</div></div>
      <div class="stat neg"><div class="label">Gastos</div><div class="value">${money(totalGastos)}</div></div>
      <div class="stat"><div class="label">Ganancia − gastos</div><div class="value">${money(ganancia - totalGastos)}</div></div>
      <div class="stat neg"><div class="label">Por cobrar</div><div class="value">${money(porCobrar)}</div></div>
    </div>`;
  document.getElementById('pfDesde').onchange = (e) => { pedFiltro.desde = e.target.value; renderPedidos(); };
  document.getElementById('pfHasta').onchange = (e) => { pedFiltro.hasta = e.target.value; renderPedidos(); };
}

// Pestaña Gastos de Bajo pedido: todos los gastos de esa categoría.
function renderGastosPedidos() {
  const el = document.getElementById('tab-gastospedidos');
  if (!el) return;
  const gastosRango = gastos.filter(g => g.categoria === CATEGORIA_GASTO_PEDIDOS)
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  const totalGastos = gastosRango.reduce((t, g) => t + (Number(g.monto) || 0), 0);
  el.innerHTML = `
    <div class="panel">
      <h2>Gastos (${gastosRango.length}) · ${money(totalGastos)}</h2>
      <form id="formGastoPedido" class="grid-form">
        <div><label>Fecha</label><input type="date" name="fecha" value="${todayISO()}" required></div>
        <div><label>Valor del gasto</label><input type="number" name="monto" min="1" required></div>
        <div><label>Detalle</label><input type="text" name="descripcion" placeholder="Ej: Publicidad Meta, empaques..." required></div>
        <div><button class="btn" type="submit">Agregar gasto</button></div>
      </form>
      ${gastosRango.length ? `<div class="table-scroll"><table>
        <thead><tr><th>Fecha</th><th>Detalle</th><th>Valor</th><th></th></tr></thead>
        <tbody>${gastosRango.map(g => `<tr><td>${fmtDate(g.fecha)}</td><td>${esc(g.descripcion) || '—'}</td><td>${money(g.monto)}</td>
          <td><button class="btn small danger" onclick="deleteGasto('${g.id}')">✕</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">Todavía no hay gastos de Bajo pedido.</div>'}
    </div>`;
  document.getElementById('formGastoPedido').addEventListener('submit', async (e) => {
    e.preventDefault(); const g = e.target;
    await guardar(() => Api.crearGasto({ fecha: g.fecha.value, categoria: CATEGORIA_GASTO_PEDIDOS, descripcion: g.descripcion.value.trim(), monto: Number(g.monto.value) || 0 }), 'Gasto registrado');
  });
}

function renderPedidos() {
  const el = document.getElementById('tab-pedidos');
  if (!el) return;
  renderResumenPedidos();
  renderGastosPedidos();
  const q = pedFiltro.texto.toLowerCase();
  const lista = pedidos.filter(p =>
    p.estado !== 'sobrante' &&
    (!pedFiltro.desde || p.fecha >= pedFiltro.desde) &&
    (!pedFiltro.hasta || p.fecha <= pedFiltro.hasta) &&
    (!pedFiltro.bodega || String(p.bodegaId) === pedFiltro.bodega) &&
    (pedFiltro.resta !== 'debe' || pedResta(p) > 0) &&
    (pedFiltro.resta !== 'pagado' || pedResta(p) === 0) &&
    (pedFiltro.envio !== 'cero' || !p.envio) &&
    (!q || (p.cliente + ' ' + p.referencia).toLowerCase().includes(q)));
  el.innerHTML = `
    <div class="panel">
      <h2>Nuevo pedido</h2>
      <form id="formPedido" class="grid-form">
        <div><label>Fecha</label><input type="date" name="fecha" value="${todayISO()}" required></div>
        <div><label>Cliente</label><input type="text" name="cliente" required></div>
        <div><label>Bodega</label><select name="bodega">${opcionesBodega('')}</select>
          <input type="text" name="bodegaNueva" placeholder="Nombre de la nueva bodega" style="display:none;margin-top:6px"></div>
        <div><label>Modelo / referencia</label><input type="text" name="referencia" placeholder="Nike Zoom rosados"></div>
        <div><label>Talla</label><select name="talla">${opcionesTalla('')}</select></div>
        <div><label>Unidades</label><select name="unidades">${opcionesUnidades(1)}</select></div>
        <div><label>Precio de venta</label><input type="number" name="venta" min="0"></div>
        <div><label>Descuento (opcional)</label><input type="number" name="descuento" min="0" placeholder="Si le bajaste el precio"></div>
        <div><label>Costo (bodega)</label><input type="number" name="costo" min="0"></div>
        <div><label>Envío</label><input type="number" name="envio" min="0"></div>
        <div><label>Abono inicial</label><input type="number" name="abono" min="0"></div>
        <div><button class="btn" type="submit">Agregar pedido</button></div>
      </form>
    </div>
    <div class="panel">
      <h2>Pedidos (${lista.length})</h2>
      <p class="muted" style="margin:-4px 0 10px">${lista.length} pedido${lista.length === 1 ? '' : 's'} · <strong>${lista.filter(p => pedResta(p) > 0).length}</strong> con deuda (${money(lista.reduce((s, p) => s + pedResta(p), 0))} por cobrar) · <strong>${lista.filter(p => pedActivo(p) && !p.envio).length}</strong> con envío $0</p>
      ${barraFiltros()}
      ${barraMasiva()}
      ${lista.length ? `<div class="table-scroll"><table class="tabla-ped">
        <thead><tr><th><input type="checkbox" id="pfSelTodos" title="Seleccionar todos los que se ven" ${lista.length && lista.every(p => pedSel.has(p.id)) ? 'checked' : ''}></th><th>Fecha</th><th>Cliente</th><th>Modelo / talla</th><th>Bodega</th><th>Venta</th><th>Costo</th><th>Envío</th><th>Ganancia</th><th>Resta</th><th class="acc-col"></th></tr></thead>
        <tbody>${lista.map(p => `<tr>
          <td><input type="checkbox" class="pfSel" data-id="${p.id}" ${pedSel.has(p.id) ? 'checked' : ''}></td>
          <td>${fmtDate(p.fecha)}</td><td>${esc(p.cliente)}</td><td>${esc(p.referencia) || '—'}<div class="muted" style="font-size:11.5px">${esc(p.talla) || '—'}${p.unidades > 1 ? ` · ${p.unidades} unid.` : ''}</div></td>
          <td>${esc(p.bodega) || '—'}</td><td>${money(p.venta)}${p.precioLista > p.venta ? `<div class="muted" style="font-size:11.5px"><s>${money(p.precioLista)}</s></div>` : ''}</td><td>${money(p.costo)}</td><td>${money(p.envio)}</td><td>${money(pedGanancia(p))}</td>
          <td>${pedResta(p) > 0 ? `<span class="badge pendiente">${money(pedResta(p))}</span>` : `<span class="badge disponible">Pagado</span>`}</td>
          <td class="acc-col"><div class="acc">${pedResta(p) ? `<button class="btn small" onclick="abrirPagoPedido(${p.id})">Abonar</button>` : ''}<button class="btn small secondary" title="Recibo (de los marcados, si esta fila está marcada)" onclick="abrirRecibo(${pedSel.has(p.id) && pedSel.size > 1 ? '' : `[${p.id}]`})">🧾</button><button class="btn small secondary" title="Editar" onclick="abrirEditarPedido(${p.id})">✎</button><button class="btn small secondary" title="Transferir a inventario bajo pedido" onclick="transferirAInventario(${p.id})">📦</button><button class="btn small danger" title="Eliminar" onclick="borrarPedido(${p.id})">✕</button></div></td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No hay pedidos con ese filtro.</div>'}
    </div>`;

  const f = document.getElementById('formPedido');
  f.bodega.addEventListener('change', () => { f.bodegaNueva.style.display = f.bodega.value === NUEVA ? 'block' : 'none'; if (f.bodega.value === NUEVA) f.bodegaNueva.focus(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nueva = f.bodega.value === NUEVA;
    if (nueva && !f.bodegaNueva.value.trim()) return showToast('Escribí el nombre de la nueva bodega.');
    const precio = Number(f.venta.value) || 0, desc = Number(f.descuento.value) || 0;
    if (desc > precio) return showToast('El descuento no puede ser mayor que el precio de venta.');
    await guardar(() => Api.crearPedido({
      fecha: f.fecha.value, cliente: f.cliente.value.trim(), bodegaId: nueva ? undefined : Number(f.bodega.value) || undefined,
      bodegaNueva: nueva ? f.bodegaNueva.value.trim() : undefined, referencia: f.referencia.value.trim(), talla: f.talla.value.trim(),
      unidades: Number(f.unidades.value) || 1, venta: precio - desc, precioLista: desc > 0 ? precio : null, costo: Number(f.costo.value) || 0,
      envio: Number(f.envio.value) || 0, abono: Number(f.abono.value) || 0,
    }), 'Pedido agregado');
  });
  const re = () => renderPedidos();
  document.querySelectorAll('.pfSel').forEach(c => c.onchange = () => {
    const id = Number(c.dataset.id); c.checked ? pedSel.add(id) : pedSel.delete(id); re();
  });
  const todos = document.getElementById('pfSelTodos');
  if (todos) todos.onchange = () => { lista.forEach(p => todos.checked ? pedSel.add(p.id) : pedSel.delete(p.id)); re(); };
  document.getElementById('pfDesdeT').onchange = (e) => { pedFiltro.desde = e.target.value; re(); };
  document.getElementById('pfHastaT').onchange = (e) => { pedFiltro.hasta = e.target.value; re(); };
  document.getElementById('pfBodega').onchange = (e) => { pedFiltro.bodega = e.target.value; re(); };
  // Filtra mientras se escribe (con una pausa corta) y devuelve el cursor al
  // cuadro, porque al redibujar la pestaña el cuadro se vuelve a crear.
  document.getElementById('pfTexto').oninput = (e) => {
    pedFiltro.texto = e.target.value;
    clearTimeout(pedFiltro._t);
    pedFiltro._t = setTimeout(() => {
      re();
      const c = document.getElementById('pfTexto');
      if (c) { c.focus(); c.setSelectionRange(c.value.length, c.value.length); }
    }, 150);
  };
}

function borrarPedido(id) { showConfirm('¿Eliminar este pedido y sus abonos?', () => guardar(() => Api.eliminarPedido(id), 'Pedido eliminado')); }

function rangoDe(tipo) {
  const hoy = todayISO(), a = Number(hoy.slice(0, 4)), m = Number(hoy.slice(5, 7));
  const dos = (n) => String(n).padStart(2, '0');
  const ultimo = (anio, mes) => new Date(anio, mes, 0).getDate();
  if (tipo === 'mes') return [`${a}-${dos(m)}-01`, `${a}-${dos(m)}-${dos(ultimo(a, m))}`];
  if (tipo === 'mespasado') {
    const pm = m === 1 ? 12 : m - 1, pa = m === 1 ? a - 1 : a;
    return [`${pa}-${dos(pm)}-01`, `${pa}-${dos(pm)}-${dos(ultimo(pa, pm))}`];
  }
  if (tipo === 'anio') return [`${a}-01-01`, `${a}-12-31`];
  return ['', ''];
}

function rangoPedidos(tipo) {
  [pedFiltro.desde, pedFiltro.hasta] = rangoDe(tipo);
  renderPedidos();
}

// ---------- Barra de filtros compacta ----------
// Una fila (búsqueda, bodega, fechas), chips de un clic y, solo si hay algo
// filtrado, etiquetas con ✕ para quitar cada filtro.
function chipsActivos() {
  const t = [];
  if (pedFiltro.texto) t.push(['texto', `“${pedFiltro.texto}”`]);
  if (pedFiltro.bodega) t.push(['bodega', 'Bodega: ' + esc((bodegas.find(b => String(b.id) === pedFiltro.bodega) || {}).nombre || '')]);
  if (pedFiltro.resta === 'debe') t.push(['resta', 'Con deuda']);
  if (pedFiltro.resta === 'pagado') t.push(['resta', 'Pagados']);
  if (pedFiltro.envio === 'cero') t.push(['envio', 'Envío $0']);
  if (pedFiltro.desde || pedFiltro.hasta)
    t.push(['fechas', `${pedFiltro.desde ? fmtDate(pedFiltro.desde) : 'inicio'} → ${pedFiltro.hasta ? fmtDate(pedFiltro.hasta) : 'hoy'}`]);
  return t;
}

function barraFiltros() {
  const chip = (activo, onclick, texto) => `<button type="button" class="chip ${activo ? 'on' : ''}" onclick="${onclick}">${texto}</button>`;
  const enRango = (t) => { const [d, h] = rangoDe(t); return pedFiltro.desde === d && pedFiltro.hasta === h; };
  const act = chipsActivos();
  return `<div class="fbar">
      <input type="text" id="pfTexto" class="f-buscar" placeholder="🔍 Buscar cliente o modelo" value="${esc(pedFiltro.texto)}">
      <select id="pfBodega" class="f-chico"><option value="">Todas las bodegas</option>${bodegas.map(b => `<option value="${b.id}" ${pedFiltro.bodega === String(b.id) ? 'selected' : ''}>${esc(b.nombre)}</option>`).join('')}</select>
      <div class="f-fechas"><input type="date" id="pfDesdeT" value="${pedFiltro.desde}" title="Desde"><span>→</span><input type="date" id="pfHastaT" value="${pedFiltro.hasta}" title="Hasta"></div>
    </div>
    <div class="fchips">
      ${chip(pedFiltro.resta === 'debe', "togglePedFiltro('resta','debe')", 'Con deuda')}
      ${chip(pedFiltro.resta === 'pagado', "togglePedFiltro('resta','pagado')", 'Pagados')}
      ${chip(pedFiltro.envio === 'cero', "togglePedFiltro('envio','cero')", 'Envío $0')}
      <span class="fsep"></span>
      ${chip(enRango('mes'), "rangoPedidos('mes')", 'Este mes')}
      ${chip(enRango('mespasado'), "rangoPedidos('mespasado')", 'Mes pasado')}
      ${chip(enRango('anio'), "rangoPedidos('anio')", 'Este año')}
    </div>
    ${act.length ? `<div class="fchips fact">${act.map(([k, t]) => `<span class="etiqueta">${t} <button type="button" title="Quitar" onclick="quitarPedFiltro('${k}')">✕</button></span>`).join('')}
      <button type="button" class="chip" onclick="quitarPedFiltro('todo')">Limpiar todo</button></div>` : ''}`;
}

function togglePedFiltro(campo, valor) {
  pedFiltro[campo] = pedFiltro[campo] === valor ? '' : valor;
  renderPedidos();
}

function quitarPedFiltro(k) {
  if (k === 'todo') Object.assign(pedFiltro, { bodega: '', texto: '', desde: '', hasta: '', resta: '', envio: '' });
  else if (k === 'fechas') { pedFiltro.desde = ''; pedFiltro.hasta = ''; }
  else pedFiltro[k] = '';
  renderPedidos();
}

// ---------- Inventario bajo pedido ----------
// Zapatos que se trajeron para un cliente, no le quedaron y no se devolvieron a
// la bodega. "Volver a pedidos" los regresa si se venden a otro cliente.

function transferirAInventario(id) {
  const p = pedidos.find(x => x.id === id); if (!p) return;
  const aviso = p.pagado > 0 ? ` Ojo: tiene abonos por ${money(p.pagado)} — acordate de devolverle esa plata al cliente.` : '';
  showConfirm(`¿Transferir "${esc(p.referencia)} ${esc(p.talla)}" de ${esc(p.cliente)} a Inventario bajo pedido? Sale de Bajo pedido (ya no cuenta como venta).${aviso}`,
    () => guardar(() => Api.estadoPedido(id, 'sobrante'), 'Pasó a Inventario bajo pedido'));
}

function volverAPedidos(id) { guardar(() => Api.estadoPedido(id, 'entregado'), 'Volvió a Bajo pedido'); }

function renderStockPedido() {
  const el = document.getElementById('tab-stockpedido');
  if (!el) return;
  const lista = pedidos.filter(p => p.estado === 'sobrante').sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  const pares = lista.reduce((t, p) => t + p.unidades, 0);
  const costo = lista.reduce((t, p) => t + p.costo + p.envio, 0);
  el.innerHTML = `
    <div class="grid-cards">
      <div class="stat"><div class="label">Pares en mano</div><div class="value">${pares}</div></div>
      <div class="stat"><div class="label">Invertido (costo + envío)</div><div class="value">${money(costo)}</div></div>
    </div>
    <div class="panel">
      <h2>Agregar zapato</h2>
      <p class="muted" style="margin-top:0">Para un par que trajiste y no tiene cliente. Si venía de un pedido, usa "Transferir a inventario" en Bajo pedido.</p>
      <form id="formStockPedido" class="grid-form">
        <div><label>Fecha</label><input type="date" name="fecha" value="${todayISO()}" required></div>
        <div><label>Bodega</label><select name="bodega">${opcionesBodega('')}</select>
          <input type="text" name="bodegaNueva" placeholder="Nombre de la nueva bodega" style="display:none;margin-top:6px"></div>
        <div><label>Modelo / referencia</label><input type="text" name="referencia" required></div>
        <div><label>Talla</label><select name="talla">${opcionesTalla('')}</select></div>
        <div><label>Unidades</label><select name="unidades">${opcionesUnidades(1)}</select></div>
        <div><label>Costo (bodega)</label><input type="number" name="costo" min="0"></div>
        <div><label>Envío</label><input type="number" name="envio" min="0"></div>
        <div><button class="btn" type="submit">Agregar</button></div>
      </form>
    </div>
    <div class="panel">
      <h2>Inventario bajo pedido (${lista.length})</h2>
      ${lista.length ? `<div class="table-scroll"><table>
        <thead><tr><th>Fecha</th><th>Modelo</th><th>Talla</th><th>Bodega</th><th>Unid.</th><th>Costo</th><th>Envío</th><th>Era de</th><th></th></tr></thead>
        <tbody>${lista.map(p => `<tr>
          <td>${fmtDate(p.fecha)}</td><td>${esc(p.referencia) || '—'}</td><td>${esc(p.talla) || '—'}</td><td>${esc(p.bodega) || '—'}</td>
          <td>${p.unidades}</td><td>${money(p.costo)}</td><td>${money(p.envio)}</td><td>${p.cliente === 'Sin cliente' ? '—' : esc(p.cliente)}</td>
          <td><button class="btn small secondary" onclick="abrirEditarPedido(${p.id})">Editar</button>
            <button class="btn small secondary" onclick="volverAPedidos(${p.id})">Volver a pedidos</button>
            <button class="btn small danger" onclick="borrarPedido(${p.id})">✕</button></td>
        </tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No hay zapatos en mano. Los que no le queden a un cliente aparecen acá con "Transferir a inventario".</div>'}
    </div>`;

  const f = document.getElementById('formStockPedido');
  f.bodega.addEventListener('change', () => { f.bodegaNueva.style.display = f.bodega.value === NUEVA ? 'block' : 'none'; if (f.bodega.value === NUEVA) f.bodegaNueva.focus(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nueva = f.bodega.value === NUEVA;
    if (nueva && !f.bodegaNueva.value.trim()) return showToast('Escribí el nombre de la nueva bodega.');
    await guardar(() => Api.crearPedido({
      fecha: f.fecha.value, cliente: 'Sin cliente', estado: 'sobrante', referencia: f.referencia.value.trim(), talla: f.talla.value,
      unidades: Number(f.unidades.value) || 1, costo: Number(f.costo.value) || 0, envio: Number(f.envio.value) || 0,
      bodegaId: nueva ? undefined : Number(f.bodega.value) || undefined, bodegaNueva: nueva ? f.bodegaNueva.value.trim() : undefined,
    }), 'Agregado a Inventario bajo pedido');
  });
}

function pagosDe(pedidoId) { return pedPagos.filter(a => a.pedidoId === pedidoId); }

function abrirEditarPedido(id) {
  const p = pedidos.find(x => x.id === id); if (!p) return;
  const num = (v) => (Number(v) ? v : '');
  // El "precio de venta" es el precio normal; lo que el cliente paga es precio − descuento.
  const precioBase = p.precioLista > p.venta ? p.precioLista : p.venta;
  const descBase = precioBase - p.venta;
  document.getElementById('modalRoot').innerHTML = `
    <div class="modal-overlay"><div class="modal">
      <h3>Editar pedido</h3>
      <form id="formEditarPedido">
        <div class="modal-row"><label>Fecha</label><input type="date" name="fecha" value="${p.fecha}" required></div>
        <div class="modal-row"><label>Cliente</label><input type="text" name="cliente" value="${esc(p.cliente)}" required></div>
        <div class="modal-row"><label>Bodega</label><select name="bodega">${opcionesBodega(p.bodegaId)}</select>
          <input type="text" name="bodegaNueva" placeholder="Nombre de la nueva bodega" style="display:none;margin-top:6px"></div>
        <div class="modal-row"><label>Modelo / referencia</label><input type="text" name="referencia" value="${esc(p.referencia)}"></div>
        <div class="modal-row"><label>Talla</label><select name="talla">${opcionesTalla(p.talla)}</select></div>
        <div class="modal-row"><label>Unidades</label><select name="unidades">${opcionesUnidades(p.unidades)}</select></div>
        <div class="modal-row"><label>Precio de venta</label><input type="number" name="venta" min="0" value="${num(precioBase)}"></div>
        <div class="modal-row"><label>Descuento</label><input type="number" name="descuento" min="0" value="${num(descBase)}" placeholder="Si le bajaste el precio">
          <div class="muted" style="margin-top:4px">Precio final: <strong id="efFinal">${money(p.venta)}</strong></div></div>
        <div class="modal-row"><label>Costo (bodega)</label><input type="number" name="costo" min="0" value="${num(p.costo)}"></div>
        <div class="modal-row"><label>Envío (puedes dejarlo vacío hasta que llegue)</label><input type="number" name="envio" min="0" value="${num(p.envio)}"></div>
        <div class="modal-row"><label>Resta (lo que todavía debe)</label><input type="number" name="resta" min="0" value="${pedResta(p)}">
          <div class="muted" style="margin-top:4px">Abonado: ${money(p.pagado)}${pagosDe(p.id).map(a => ` · ${fmtDate(a.fecha)} ${money(a.monto)}`).join('')}<br>Si cambias la resta, los abonos se ajustan solos.</div></div>
        <div class="modal-actions"><button type="button" class="btn secondary" onclick="closeModal()">Cancelar</button><button class="btn" type="submit">Guardar cambios</button></div>
      </form></div></div>`;
  const f = document.getElementById('formEditarPedido');
  // Al cambiar precio o descuento se actualiza el precio final y lo que resta (si no lo escribiste tú).
  let restaTocada = false;
  f.resta.addEventListener('input', () => { restaTocada = true; });
  const recalcular = () => {
    const fin = Math.max((Number(f.venta.value) || 0) - (Number(f.descuento.value) || 0), 0);
    document.getElementById('efFinal').textContent = money(fin);
    if (!restaTocada) f.resta.value = Math.max(fin - p.pagado, 0);
  };
  f.venta.addEventListener('input', recalcular); f.descuento.addEventListener('input', recalcular);
  f.bodega.addEventListener('change', () => { f.bodegaNueva.style.display = f.bodega.value === NUEVA ? 'block' : 'none'; if (f.bodega.value === NUEVA) f.bodegaNueva.focus(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nueva = f.bodega.value === NUEVA;
    if (nueva && !f.bodegaNueva.value.trim()) return showToast('Escribí el nombre de la nueva bodega.');
    const precio = Number(f.venta.value) || 0, desc = Number(f.descuento.value) || 0;
    if (desc > precio) return showToast('El descuento no puede ser mayor que el precio de venta.');
    const datos = {
      fecha: f.fecha.value, cliente: f.cliente.value.trim(), referencia: f.referencia.value.trim(), talla: f.talla.value.trim(),
      unidades: Number(f.unidades.value) || 1, venta: precio - desc, precioLista: desc > 0 ? precio : null, costo: Number(f.costo.value) || 0, envio: Number(f.envio.value) || 0,
    };
    if (nueva) datos.bodegaNueva = f.bodegaNueva.value.trim(); else datos.bodegaId = Number(f.bodega.value) || null;
    // Solo se manda la resta si la cambiaste: así, si solo editas la venta,
    // los abonos quedan como estaban y la resta se recalcula sola.
    if (restaTocada && f.resta.value !== '' && Number(f.resta.value) !== pedResta(p)) datos.resta = Number(f.resta.value);
    if (await guardar(() => Api.editarPedido(id, datos), 'Pedido actualizado')) closeModal();
  });
}

function abrirPagoPedido(id) {
  const p = pedidos.find(x => x.id === id); if (!p) return;
  const resta = pedResta(p);
  const prev = pedPagos.filter(a => a.pedidoId === id);
  document.getElementById('modalRoot').innerHTML = `
    <div class="modal-overlay"><div class="modal">
      <h3>Abono — ${esc(p.cliente)}</h3>
      <p class="muted">${esc(p.referencia)} ${esc(p.talla)} · Venta ${money(p.venta)} · <strong style="color:var(--red)">Debe ${money(resta)}</strong></p>
      <form id="formPago">
        <div class="modal-row"><label>Fecha</label><input type="date" name="fecha" value="${todayISO()}" required></div>
        <div class="modal-row"><label>Monto del abono</label><input type="number" name="monto" min="1" max="${resta}" placeholder="50000" required>
          <button type="button" class="btn small secondary" style="margin-top:6px" onclick="document.querySelector('#formPago [name=monto]').value = ${resta}">Pagó todo lo que debía</button></div>
        <div class="modal-row"><label>Nota</label><input type="text" name="nota"></div>
        ${prev.length ? `<div class="modal-row"><label>Abonos anteriores</label>${prev.map(a => `<div class="muted">${fmtDate(a.fecha)} · ${money(a.monto)} <a href="#" onclick="event.preventDefault();quitarPago(${a.id})">quitar</a></div>`).join('')}</div>` : ''}
        <div class="modal-actions"><button type="button" class="btn secondary" onclick="closeModal()">Cancelar</button><button class="btn" type="submit">Registrar</button></div>
      </form></div></div>`;
  document.getElementById('formPago').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    if (await guardar(() => Api.crearPago(id, Number(f.monto.value), f.fecha.value, f.nota.value.trim()), 'Abono registrado')) closeModal();
  });
}
async function quitarPago(id) { if (await guardar(() => Api.eliminarPago(id), 'Abono quitado')) closeModal(); }

function renderBodegas() {
  const el = document.getElementById('tab-bodegas');
  if (!el) return;
  const filas = bodegas.map(b => {
    const ps = pedidos.filter(p => p.bodegaId === b.id && pedActivo(p));
    return { b, n: ps.length, costo: ps.reduce((s, p) => s + p.costo, 0), ganancia: ps.reduce((s, p) => s + pedGanancia(p), 0), cobrar: ps.reduce((s, p) => s + pedResta(p), 0) };
  }).sort((a, b) => b.n - a.n);
  el.innerHTML = `<div class="panel"><h2>Bodegas</h2>
    ${filas.length ? `<div class="table-scroll"><table>
      <thead><tr><th>Bodega</th><th>Pedidos</th><th>Costo total</th><th>Ganancia</th><th>Por cobrar</th></tr></thead>
      <tbody>${filas.map(r => `<tr><td>${esc(r.b.nombre)}${r.b.frecuente ? ' ⭐' : ''}</td><td>${r.n}</td><td>${money(r.costo)}</td><td>${money(r.ganancia)}</td><td>${money(r.cobrar)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty">Aún no hay bodegas.</div>'}
    <p class="muted">⭐ = frecuentes (salen primero en el desplegable). Para sumar una nueva, elegí "Otra bodega" al crear un pedido.</p></div>`;
}

// ---------- Edición masiva ----------
function barraMasiva() {
  const ids = [...pedSel].filter(id => pedidos.some(p => p.id === id));
  if (!ids.length) return '';
  return `<div class="panel" style="margin:10px 0;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
    <strong>${ids.length} seleccionado${ids.length === 1 ? '' : 's'}</strong>
    <button class="btn small" onclick="abrirRecibo()">🧾 Recibo</button>
    <button class="btn small" onclick="abrirEdicionMasiva()">Editar envío / costo / bodega</button>
    <button class="btn small secondary" onclick="pedSel.clear();renderPedidos()">Quitar selección</button></div>`;
}

function abrirEdicionMasiva() {
  const ids = [...pedSel].filter(id => pedidos.some(p => p.id === id));
  if (!ids.length) return;
  document.getElementById('modalRoot').innerHTML = `
    <div class="modal-overlay"><div class="modal">
      <h3>Editar ${ids.length} pedido${ids.length === 1 ? '' : 's'}</h3>
      <p class="muted">Solo se cambian los campos que llenes; los vacíos se dejan como están.</p>
      <form id="formMasivo">
        <div class="modal-row"><label>Envío</label><input type="number" name="envio" min="0" placeholder="Ej: 4500 (0 para dejarlo en $0)"></div>
        <div class="modal-row"><label>Costo (bodega)</label><input type="number" name="costo" min="0"></div>
        <div class="modal-row"><label>Bodega</label><select name="bodega">${opcionesBodega('')}</select>
          <input type="text" name="bodegaNueva" placeholder="Nombre de la nueva bodega" style="display:none;margin-top:6px"></div>
        <div class="modal-actions"><button type="button" class="btn secondary" onclick="closeModal()">Cancelar</button><button class="btn" type="submit">Aplicar</button></div>
      </form></div></div>`;
  const f = document.getElementById('formMasivo');
  f.bodega.addEventListener('change', () => { f.bodegaNueva.style.display = f.bodega.value === NUEVA ? 'block' : 'none'; });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const nueva = f.bodega.value === NUEVA;
    const datos = { ids };
    if (f.envio.value !== '') datos.envio = Number(f.envio.value);
    if (f.costo.value !== '') datos.costo = Number(f.costo.value);
    if (nueva && f.bodegaNueva.value.trim()) datos.bodegaNueva = f.bodegaNueva.value.trim();
    else if (f.bodega.value && !nueva) datos.bodegaId = Number(f.bodega.value);
    const cambios = ['envio', 'costo', 'bodegaId', 'bodegaNueva'].filter(k => datos[k] !== undefined);
    if (!cambios.length) return showToast('Llena al menos un campo para cambiar.');
    const resumen = [datos.envio !== undefined && `envío ${money(datos.envio)}`, datos.costo !== undefined && `costo ${money(datos.costo)}`,
      (datos.bodegaId !== undefined || datos.bodegaNueva) && 'bodega'].filter(Boolean).join(', ');
    showConfirm(`¿Cambiar ${resumen} a ${ids.length} pedido${ids.length === 1 ? '' : 's'}?`, async () => {
      if (await guardar(() => Api.editarPedidosMasivo(datos), 'Pedidos actualizados')) { pedSel.clear(); renderPedidos(); }
    });
  });
}

// ---------- Recibo de pago ----------
// Se dibuja en un canvas (sin librerías) y se descarga o comparte como imagen.
// Usa el precio de lista de cada pedido para mostrar "antes / descuento / final".
let _logoRecibo = null;
function cargarLogoRecibo() {
  if (_logoRecibo) return Promise.resolve(_logoRecibo);
  return new Promise((ok) => { const i = new Image(); i.onload = () => ok(_logoRecibo = i); i.onerror = () => ok(null); i.src = 'logo.png'; });
}

// "Venta del 03/12/2026", o el rango si los pares se vendieron en días distintos.
function etiquetaFechaVenta(fechas) {
  const f = [...new Set(fechas.filter(Boolean))].sort();
  if (!f.length) return '';
  return f.length === 1 ? `Venta del ${fmtDate(f[0])}` : `Ventas del ${fmtDate(f[0])} al ${fmtDate(f[f.length - 1])}`;
}

function fechaLarga(iso) {
  return new Date(iso + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
}

function dibujarRecibo({ logo, cliente, fechaTxt, items, abonos, nota }) {
  const W = 640, PAD = 40, ESC = 2, FILA = 52;
  const antes = items.reduce((s, i) => s + i.antes, 0), total = items.reduce((s, i) => s + i.final, 0);
  const abono = abonos.reduce((s, a) => s + a.monto, 0);
  const desc = antes - total, saldo = Math.max(total - abono, 0);
  const pares = items.reduce((s, i) => s + i.unidades, 0);
  const lineasNota = nota ? nota.split('\n').slice(0, 4) : [];
  const H = 132 + 100 + 44 + items.length * FILA + 24 + ((desc > 0 ? 2 : 0) + 1 + (abonos.length ? abonos.length : 0) + 1) * 28 + 52 + 70 + 22 + lineasNota.length * 20 + 50;
  const c = document.createElement('canvas'); c.width = W * ESC; c.height = H * ESC;
  const g = c.getContext('2d'); g.scale(ESC, ESC);
  const F = (peso, px) => `${peso} ${px}px Inter, "Segoe UI", Arial, sans-serif`;
  const t = (txt, x, y, { f = F(400, 14), col = '#1d1b17', al = 'left' } = {}) => { g.font = f; g.fillStyle = col; g.textAlign = al; g.fillText(txt, x, y); };
  const cortar = (txt, max, f) => { g.font = f; if (g.measureText(txt).width <= max) return txt; while (txt.length > 1 && g.measureText(txt + '…').width > max) txt = txt.slice(0, -1); return txt + '…'; };
  const linea = (y, col = '#eee9de', x1 = PAD, x2 = W - PAD) => { g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x1, y); g.lineTo(x2, y); g.stroke(); };

  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  // Encabezado negro con el logo
  g.fillStyle = '#000'; g.fillRect(0, 0, W, 128);
  g.fillStyle = '#e8a33d'; g.fillRect(0, 128, W, 4);
  if (logo) { const hl = 92, wl = hl * logo.width / logo.height; g.drawImage(logo, 32, 18, wl, hl); }
  else t('YEBRON STYLE', 32, 70, { f: F(800, 28), col: '#e8a33d' });
  t('Recibo de pago', W - 32, 62, { f: F(700, 17), col: '#fff', al: 'right' });
  t(fechaTxt, W - 32, 84, { f: F(400, 12.5), col: '#cbb98a', al: 'right' });

  // Cliente
  let y = 132 + 38;
  t('CLIENTE', PAD, y, { f: F(500, 11.5), col: '#7a746a' });
  t(cortar(cliente || '—', W - 2 * PAD, F(700, 17)), PAD, y + 24, { f: F(700, 17) });
  t(`${pares} par${pares === 1 ? '' : 'es'}`, PAD, y + 44, { f: F(400, 13), col: '#7a746a' });

  // Tabla
  y += 76;
  const xAntes = W - PAD - 190, xDesc = W - PAD - 100, xFin = W - PAD;
  const hd = { f: F(700, 11), col: '#7a746a' };
  t('PRODUCTO', PAD, y, hd); t('ANTES', xAntes, y, { ...hd, al: 'right' }); t('DESCUENTO', xDesc, y, { ...hd, al: 'right' }); t('PRECIO FINAL', xFin, y, { ...hd, al: 'right' });
  linea(y + 10, '#ddd6c8'); y += 10;
  for (const i of items) {
    const d = i.antes - i.final;
    t(cortar(i.nombre, 240, F(700, 14.5)), PAD, y + 24, { f: F(700, 14.5) });
    t(i.sub, PAD, y + 41, { f: F(400, 12), col: '#8a847a' });
    // Estado de cada par: si ya está pago sale "Pagado"; si tiene abono, cuánto resta.
    const wSub = i.sub ? (g.font = F(400, 12), g.measureText(i.sub + '   ').width) : 0;
    if (i.final > 0 && i.resta === 0) t('✔ Pagado', PAD + wSub, y + 41, { f: F(700, 12), col: '#2f8f6b' });
    else if (i.pagado > 0) t(`Abonó ${money(i.pagado)} · Resta ${money(i.resta)}`, PAD + wSub, y + 41, { f: F(600, 12), col: '#c9801a' });
    if (d > 0) {
      t(money(i.antes), xAntes, y + 24, { col: '#a39d92', al: 'right' });
      const w = g.measureText(money(i.antes)).width; g.strokeStyle = '#a39d92'; g.beginPath(); g.moveTo(xAntes - w, y + 19); g.lineTo(xAntes, y + 19); g.stroke();
      t('−' + money(d), xDesc, y + 24, { f: F(600, 14), col: '#2f8f6b', al: 'right' });
    } else { t(money(i.antes), xAntes, y + 24, { al: 'right' }); t('—', xDesc, y + 24, { col: '#2f8f6b', al: 'right' }); }
    t(money(i.final), xFin, y + 24, { f: F(700, 14.5), al: 'right' });
    y += FILA; linea(y);
  }

  // Totales
  y += 28; const xl = W - PAD - 300;
  const fila = (a, b, o = {}) => { t(a, xl, y, { f: o.f || F(400, 14), col: o.col }); t(b, xFin, y, { f: o.fb || o.f || F(400, 14), col: o.col, al: 'right' }); y += 28; };
  if (desc > 0) { fila('Subtotal antes de descuentos', money(antes)); fila('Descuentos aplicados', '−' + money(desc), { col: '#2f8f6b', f: F(600, 14) }); }
  fila('Total a pagar', money(total), { f: F(700, 14.5) });
  linea(y - 14, '#ddd6c8', xl, xFin); y += 4;
  t('ABONOS RECIBIDOS', xl, y, { f: F(700, 11), col: '#7a746a' }); y += 24;
  for (const a of abonos) fila(`Abono · ${fmtDate(a.fecha)}`, money(a.monto), { f: F(400, 13.5), fb: F(600, 13.5) });
  fila('Total abonos', money(abono), { f: F(700, 14.5) });

  // Saldo
  y += 6;
  const pagado = saldo <= 0;
  g.fillStyle = pagado ? '#e6f4ee' : '#fdf3e1'; g.strokeStyle = pagado ? '#a9d9c4' : '#f0d49c';
  g.beginPath(); g.roundRect(PAD, y, W - 2 * PAD, 48, 10); g.fill(); g.stroke();
  t(pagado ? '¡Pagado completo!' : 'Saldo pendiente', PAD + 16, y + 30, { f: F(700, 16), col: pagado ? '#2f8f6b' : '#1d1b17' });
  if (!pagado) t(money(saldo), W - PAD - 16, y + 30, { f: F(700, 16), al: 'right' });
  y += 48 + 22;

  // Nota y pie
  for (const l of lineasNota) { t(l, W / 2, y, { f: F(400, 13), col: '#5b564d', al: 'center' }); y += 20; }
  y += 14; g.setLineDash([4, 4]); linea(y, '#d8d1c3'); g.setLineDash([]);
  t('¡Gracias por tu compra! 🙌', W / 2, y + 30, { f: F(400, 13), col: '#7a746a', al: 'center' });
  return c;
}

async function abrirRecibo(idsPedidos) {
  const ids = idsPedidos || [...pedSel];
  const lista = ids.map(id => pedidos.find(p => p.id === id)).filter(Boolean);
  if (!lista.length) return showToast('Marca al menos un pedido para hacer el recibo.');
  // Todo se lee de lo guardado (pedidos y abonos), así el recibo siempre coincide con la app.
  const armar = () => {
    const vivos = ids.map(id => pedidos.find(p => p.id === id)).filter(Boolean);
    const items = vivos.map(p => ({
      nombre: (p.referencia || 'Pedido') + (p.unidades > 1 ? ` ×${p.unidades}` : ''),
      sub: p.talla || '',
      antes: Math.max(p.precioLista || 0, p.venta), final: p.venta, unidades: p.unidades,
      pagado: pedActivo(p) ? p.pagado : 0, resta: pedResta(p),
    }));
    const porFecha = {};
    for (const a of pedPagos) { const q = vivos.find(p => p.id === a.pedidoId); if (q && pedActivo(q)) porFecha[a.fecha] = (porFecha[a.fecha] || 0) + a.monto; }
    const abonos = Object.keys(porFecha).sort().map(f => ({ fecha: f, monto: porFecha[f] }));
    return { items, abonos, fechaTxt: etiquetaFechaVenta(vivos.map(p => p.fecha)) };
  };
  return abrirReciboGenerico({ cliente: [...new Set(lista.map(p => p.cliente))].join(' / '), armar,
    abonar: (monto, fecha) => Api.abonoGeneral({ ids, monto, fecha }) });
}

// Recibo de Inventario propio → Ventas (usa las ventas y abonos de esa pestaña).
async function abrirReciboVentas(idsVentas) {
  const ids = (idsVentas || [...ventasSel]).map(String);
  const lista = ids.map(id => units.find(u => u.id === id)).filter(u => u && u.estado === 'vendido');
  if (!lista.length) return showToast('Marca al menos una venta para hacer el recibo.');
  const armar = () => {
    const vivos = ids.map(id => units.find(u => u.id === id)).filter(u => u && u.estado === 'vendido');
    const items = vivos.map(u => ({
      nombre: u.modelo || 'Zapatos', sub: u.talla || '', antes: u.venta, final: u.venta, unidades: 1,
      pagado: u.abono, resta: computed(u).resta,
    }));
    const porFecha = {};
    for (const a of abonos) if (vivos.some(u => u.id === a.unitId)) porFecha[a.fecha] = (porFecha[a.fecha] || 0) + a.monto;
    return { items, abonos: Object.keys(porFecha).sort().map(f => ({ fecha: f, monto: porFecha[f] })), fechaTxt: etiquetaFechaVenta(vivos.map(u => u.fechaVenta)) };
  };
  return abrirReciboGenerico({ cliente: [...new Set(lista.map(u => u.cliente).filter(Boolean))].join(' / '), armar,
    abonar: (monto, fecha) => Api.abonoGeneralVentas({ ids: ids.map(Number), monto, fecha }) });
}

// Ventana del recibo (la comparten Bajo pedido e Inventario propio).
// armar() devuelve { items, abonos } leyendo lo guardado; abonar(monto, fecha) registra el abono general.
async function abrirReciboGenerico({ cliente, armar, abonar }) {
  const logo = await cargarLogoRecibo();
  if (document.fonts && document.fonts.load) { try { await document.fonts.load('700 14px Inter'); await document.fonts.load('400 14px Inter'); } catch (e) {} }
  document.getElementById('modalRoot').innerHTML = `
    <div class="modal-overlay"><div class="modal ancho">
      <h3>Recibo de pago</h3>
      <div class="recibo-campos">
        <div><label>Cliente</label><input type="text" id="rcCliente" value="${esc(cliente)}"></div>
        <div><label>Fecha de la venta (la del sistema)</label><input type="text" id="rcFecha" value="${esc(armar().fechaTxt)}"></div>
      </div>
      <div class="recibo-campos" style="align-items:end">
        <div><label>Abono nuevo (se reparte del par más barato al más caro)</label><input type="number" id="rcAbonoMonto" min="1" placeholder="Ej: 200000"></div>
        <div><label>Fecha del abono</label><input type="date" id="rcAbonoFecha" value="${todayISO()}"></div>
        <div><button type="button" class="btn" id="rcAbonar">Registrar abono</button></div>
      </div>
      <div class="recibo-campos" style="align-items:end">
        <div><label>WhatsApp del cliente</label><input type="tel" id="rcTel" value="${esc(telDe(cliente))}" placeholder="Ej: 3001234567"></div>
        <div><button type="button" class="btn" id="rcWsp" style="background:#25d366;border-color:#25d366;color:#fff">💬 Cobrar por WhatsApp</button></div>
      </div>
      <div class="modal-row"><label>Mensaje al pie (opcional)</label><input type="text" id="rcNota" placeholder="Ej: WhatsApp 300 000 0000 · @yebronstyle"></div>
      <img class="recibo-prev" id="rcPrev" alt="Vista previa del recibo">
      <div class="modal-actions">
        <button type="button" class="btn secondary" onclick="closeModal()">Cerrar</button>
        <button type="button" class="btn secondary" id="rcCompartir" style="display:none">Compartir</button>
        <button type="button" class="btn" id="rcDescargar">Descargar imagen</button>
      </div></div></div>`;
  const val = (id) => document.getElementById(id).value;
  const hacer = () => { const d = armar(); return dibujarRecibo({ logo, cliente: val('rcCliente').trim(), fechaTxt: val('rcFecha').trim(), items: d.items, abonos: d.abonos, nota: val('rcNota').trim() }); };
  const pintar = () => { document.getElementById('rcPrev').src = hacer().toDataURL('image/png'); };
  ['rcCliente', 'rcFecha', 'rcNota'].forEach(id => document.getElementById(id).addEventListener('input', pintar));
  pintar();
  document.getElementById('rcAbonar').onclick = async () => {
    const monto = Number(val('rcAbonoMonto'));
    if (!(monto > 0)) return showToast('Escribe el valor del abono.');
    try {
      const r = await abonar(monto, val('rcAbonoFecha') || todayISO());
      await cargarDatos();
      document.getElementById('rcAbonoMonto').value = '';
      pintar();
      showToast(r.sobrante > 0 ? `Se repartieron ${money(r.repartido)}; sobraron ${money(r.sobrante)} que no se registraron (ya no debían más).` : `Abono de ${money(r.repartido)} repartido en ${r.detalle.length} ${r.detalle.length === 1 ? 'par' : 'pares'}.`);
    } catch (err) { showToast(err.message); }
  };
  const nombre = () => 'recibo-' + (val('rcCliente').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cliente') + '.png';
  const aBlob = () => new Promise(ok => hacer().toBlob(ok, 'image/png'));
  document.getElementById('rcDescargar').onclick = async () => {
    const url = URL.createObjectURL(await aBlob()); const a = document.createElement('a'); a.href = url; a.download = nombre(); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // Cobro por WhatsApp (desde tu WhatsApp personal). WhatsApp no deja adjuntar una imagen por enlace:
  //  · celular: abre "Compartir" con el recibo y el mensaje ya escritos → eliges el chat del cliente.
  //  · computador: abre el chat del cliente con el mensaje y deja el recibo copiado → pegas con Ctrl+V.
  document.getElementById('rcWsp').onclick = async () => {
    const tel = val('rcTel').trim(), num = telWa(tel), quien = val('rcCliente').trim();
    if (num.replace(/\D/g, '').length < 10) return showToast('Escribe el WhatsApp del cliente.');
    const d = armar(), saldo = d.items.reduce((s, i) => s + (i.resta || 0), 0);
    const primero = (quien.split(/[ /]/)[0] || '').trim();
    const msg = saldo > 0
      ? `Hola ${primero} 👋, te saluda Yebron Style. Te recuerdo que tienes un saldo pendiente de ${money(saldo)}. Te comparto tu recibo con el detalle. ¡Quedo atento a tu pago, gracias! 🙌`
      : `Hola ${primero} 👋, te saluda Yebron Style. Te comparto tu recibo: tu compra está pagada completa. ¡Gracias por tu compra! 🙌`;
    guardarTelCliente(quien, tel).catch(() => {});
    const archivo = async () => new File([await aBlob()], nombre(), { type: 'image/png' });
    try {
      const f = await archivo();
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        await navigator.share({ files: [f], text: msg });
        return showToast('Elige el chat de ' + (primero || 'tu cliente') + ' (' + tel + ').');
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const ventana = window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(msg), '_blank');
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': aBlob() })]); showToast('Recibo copiado: en el chat pégalo con Ctrl+V.'); }
    catch (e) { showToast('No se pudo copiar el recibo: usa "Descargar imagen" y adjúntalo.'); }
    if (!ventana) showToast('El navegador bloqueó la ventana de WhatsApp: permítela e intenta otra vez.');
  };
  // En el celular: mandar la imagen directo por WhatsApp u otra app.
  try {
    const prueba = new File([new Blob()], 'x.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [prueba] })) {
      const b = document.getElementById('rcCompartir'); b.style.display = '';
      b.onclick = async () => { try { await navigator.share({ files: [new File([await aBlob()], nombre(), { type: 'image/png' })] }); } catch (e) {} };
    }
  } catch (e) {}
}
