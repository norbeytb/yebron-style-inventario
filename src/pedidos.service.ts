// pedidos.service.ts
//
// "Bajo pedido": el cliente pide primero, Norbey le compra el par a una
// bodega ajena y se lo entrega. Cada fila de `pedidos` es una línea (una
// referencia/talla, con sus unidades); un cliente con varios pares tiene
// varias filas. Los pagos viven en `pedido_pagos`; ganancia y saldo se
// calculan al vuelo, igual que en el inventario propio.

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from './db.service';
import { fechaOpcional, formatearFecha, hoyColombia, numeroNoNegativo, texto } from './utilidades';

// 'sobrante' = par que se trajo para un cliente, no le quedó y no se devolvió a la
// bodega: vive en la sección "Inventario bajo pedido" (no se mezcla con el inventario propio).
export const ESTADOS_PEDIDO = ['pedido', 'comprado', 'enviado', 'entregado', 'cancelado', 'sobrante'];

export interface Bodega { id: number; nombre: string; frecuente: boolean; activa: boolean }
export interface Pedido {
  id: number; fecha: string; cliente: string; bodegaId: number | null; bodega: string | null;
  referencia: string; talla: string; unidades: number; venta: number; costo: number; envio: number;
  estado: string; nota: string | null; pagado: number; precioLista: number | null;
}
export interface PedidoPago { id: number; pedidoId: number; monto: number; fecha: string; nota: string | null }

export interface CrearPedidoDto {
  fecha?: string; cliente: string; bodegaId?: number; bodegaNueva?: string; referencia?: string; talla?: string;
  unidades?: number; venta?: number; precioLista?: number | string | null; costo?: number; envio?: number; estado?: string; nota?: string; abono?: number;
  // Solo al editar: lo que todavía debe el cliente (ajusta los abonos).
  resta?: number | string;
}

const SELECT_PEDIDOS = `
  SELECT p.*, b.nombre AS bodega, COALESCE(s.total, 0) AS pagado
  FROM pedidos p
  LEFT JOIN bodegas b ON b.id = p.bodega_id
  LEFT JOIN (SELECT pedido_id, SUM(monto) AS total FROM pedido_pagos GROUP BY pedido_id) s ON s.pedido_id = p.id
`;

@Injectable()
export class PedidosService {
  constructor(private readonly db: DbService) {}

  private mapear(f: any): Pedido {
    return {
      id: f.id, fecha: formatearFecha(f.fecha) as string, cliente: f.cliente, bodegaId: f.bodega_id, bodega: f.bodega,
      referencia: f.referencia || '', talla: f.talla || '', unidades: f.unidades, venta: Number(f.venta),
      costo: Number(f.costo), envio: Number(f.envio), estado: f.estado, nota: f.nota, pagado: Number(f.pagado) || 0,
      precioLista: f.precio_lista === null || f.precio_lista === undefined ? null : Number(f.precio_lista),
    };
  }

  // Precio de lista opcional: vacío o 0 = sin precio de lista.
  private precioLista(v: any): number | null {
    if (v === undefined || v === null || String(v) === '') return null;
    const n = numeroNoNegativo(v, 'El precio de lista');
    return n > 0 ? n : null;
  }

  async listarBodegas(): Promise<Bodega[]> {
    const r = await this.db.pool().query(`SELECT id, nombre, frecuente, activa FROM bodegas ORDER BY frecuente DESC, lower(nombre)`);
    return r.rows;
  }

  // Crea la bodega si no existe (sin importar mayúsculas/espacios) y devuelve su id.
  async obtenerOCrearBodega(nombre: string): Promise<number> {
    const limpio = texto(nombre)?.replace(/\s+/g, ' ');
    if (!limpio) throw new BadRequestException('Falta el nombre de la bodega.');
    const r = await this.db.pool().query(
      `INSERT INTO bodegas (nombre) VALUES ($1)
       ON CONFLICT (lower(nombre)) DO UPDATE SET activa = true RETURNING id`,
      [limpio],
    );
    return r.rows[0].id;
  }

  async listar(): Promise<Pedido[]> {
    const r = await this.db.pool().query(`${SELECT_PEDIDOS} ORDER BY p.fecha DESC, p.id DESC`);
    return r.rows.map((f) => this.mapear(f));
  }

  async crear(dto: CrearPedidoDto): Promise<Pedido> {
    const cliente = texto(dto.cliente);
    if (!cliente) throw new BadRequestException('Falta el nombre del cliente.');
    const estado = dto.estado || 'entregado';
    if (!ESTADOS_PEDIDO.includes(estado)) throw new BadRequestException('Estado no válido.');
    const unidades = Math.floor(numeroNoNegativo(dto.unidades ?? 1, 'Las unidades'));
    if (unidades < 1) throw new BadRequestException('Las unidades tienen que ser al menos 1.');
    const venta = numeroNoNegativo(dto.venta, 'La venta');
    const abono = Math.min(numeroNoNegativo(dto.abono, 'El abono'), venta);
    const fecha = fechaOpcional(dto.fecha, 'La fecha') || hoyColombia();
    let bodegaId: number | null = dto.bodegaId ? Number(dto.bodegaId) : null;
    if (!bodegaId && texto(dto.bodegaNueva)) bodegaId = await this.obtenerOCrearBodega(dto.bodegaNueva as string);

    const id = await this.db.transaccion(async (client) => {
      const r = await client.query(
        `INSERT INTO pedidos (fecha, cliente, bodega_id, referencia, talla, unidades, venta, costo, envio, estado, nota, precio_lista)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [fecha, cliente, bodegaId, texto(dto.referencia), texto(dto.talla), unidades, venta,
         numeroNoNegativo(dto.costo, 'El costo'), numeroNoNegativo(dto.envio, 'El envío'), estado, texto(dto.nota), this.precioLista(dto.precioLista)],
      );
      if (abono > 0) await client.query(`INSERT INTO pedido_pagos (pedido_id, monto, fecha) VALUES ($1,$2,$3)`, [r.rows[0].id, abono, fecha]);
      return r.rows[0].id as number;
    });
    return this.obtener(id);
  }

  async obtener(id: number): Promise<Pedido> {
    const r = await this.db.pool().query(`${SELECT_PEDIDOS} WHERE p.id = $1`, [id]);
    if (!r.rowCount) throw new NotFoundException('No existe ese pedido.');
    return this.mapear(r.rows[0]);
  }

  // Edita cualquier campo de un pedido. Solo cambia los campos que vienen.
  async editar(id: number, dto: Partial<CrearPedidoDto>): Promise<Pedido> {
    const sets: string[] = [];
    const vals: any[] = [id];
    const poner = (columna: string, valor: any) => { vals.push(valor); sets.push(`${columna} = $${vals.length}`); };
    if (dto.fecha !== undefined) {
      const f = fechaOpcional(dto.fecha, 'La fecha');
      if (!f) throw new BadRequestException('La fecha no puede quedar vacía.');
      poner('fecha', f);
    }
    if (dto.cliente !== undefined) {
      const c = texto(dto.cliente);
      if (!c) throw new BadRequestException('El cliente no puede quedar vacío.');
      poner('cliente', c);
    }
    if (dto.bodegaNueva !== undefined && texto(dto.bodegaNueva)) poner('bodega_id', await this.obtenerOCrearBodega(dto.bodegaNueva));
    else if (dto.bodegaId !== undefined) poner('bodega_id', dto.bodegaId ? Number(dto.bodegaId) : null);
    if (dto.referencia !== undefined) poner('referencia', texto(dto.referencia));
    if (dto.talla !== undefined) poner('talla', texto(dto.talla));
    if (dto.unidades !== undefined) {
      const u = Math.floor(numeroNoNegativo(dto.unidades, 'Las unidades'));
      if (u < 1) throw new BadRequestException('Las unidades tienen que ser al menos 1.');
      poner('unidades', u);
    }
    if (dto.venta !== undefined) poner('venta', numeroNoNegativo(dto.venta, 'La venta'));
    if (dto.precioLista !== undefined) poner('precio_lista', this.precioLista(dto.precioLista));
    if (dto.costo !== undefined) poner('costo', numeroNoNegativo(dto.costo, 'El costo'));
    if (dto.envio !== undefined) poner('envio', numeroNoNegativo(dto.envio, 'El envío'));
    if (dto.nota !== undefined) poner('nota', texto(dto.nota));
    const cambiaResta = dto.resta !== undefined && dto.resta !== null && String(dto.resta) !== '';
    const resta = cambiaResta ? numeroNoNegativo(dto.resta, 'Lo que resta') : 0;

    // Todo en una transacción: o se guarda el pedido con sus abonos ajustados, o nada.
    await this.db.transaccion(async (client) => {
      if (sets.length) {
        const r = await client.query(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = $1`, vals);
        if (!r.rowCount) throw new NotFoundException('No existe ese pedido.');
      }
      const actual = await client.query(`SELECT venta FROM pedidos WHERE id = $1 FOR UPDATE`, [id]);
      if (!actual.rowCount) throw new NotFoundException('No existe ese pedido.');
      if (!cambiaResta) return;

      // "Resta" manda: lo abonado tiene que ser venta − resta. Si falta, se
      // suma un abono de ajuste; si sobra, se recortan los abonos más recientes.
      const venta = Number(actual.rows[0].venta);
      if (resta > venta) throw new BadRequestException('Lo que resta no puede ser mayor que la venta.');
      const objetivo = venta - resta;
      const pagos = (await client.query(`SELECT id, monto FROM pedido_pagos WHERE pedido_id = $1 ORDER BY fecha DESC, id DESC`, [id])).rows;
      const pagado = pagos.reduce((t, p) => t + Number(p.monto), 0);
      if (objetivo > pagado) {
        await client.query(`INSERT INTO pedido_pagos (pedido_id, monto, fecha, nota) VALUES ($1, $2, $3, 'Ajuste al editar el pedido')`, [id, objetivo - pagado, hoyColombia()]);
      } else {
        let exceso = pagado - objetivo;
        for (const p of pagos) {
          if (exceso <= 0) break;
          const monto = Number(p.monto);
          if (monto <= exceso) {
            await client.query(`DELETE FROM pedido_pagos WHERE id = $1`, [p.id]);
            exceso -= monto;
          } else {
            await client.query(`UPDATE pedido_pagos SET monto = $2 WHERE id = $1`, [p.id, monto - exceso]);
            exceso = 0;
          }
        }
      }
    });
    return this.obtener(id);
  }

  // Edición masiva: envío, costo y/o bodega de varios pedidos a la vez, en una
  // sola transacción (o se actualizan todos o ninguno).
  async editarMasivo(b: { ids: number[]; envio?: any; costo?: any; bodegaId?: any; bodegaNueva?: string }): Promise<{ actualizados: number }> {
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    if (!ids.length) throw new BadRequestException('No elegiste ningún pedido.');
    if (ids.length > 500) throw new BadRequestException('Son demasiados pedidos a la vez.');
    const sets: string[] = [];
    const vals: any[] = [ids];
    const poner = (columna: string, valor: any) => { vals.push(valor); sets.push(`${columna} = $${vals.length}`); };
    const dado = (v: any) => v !== undefined && v !== null && String(v) !== '';
    if (dado(b.envio)) poner('envio', numeroNoNegativo(b.envio, 'El envío'));
    if (dado(b.costo)) poner('costo', numeroNoNegativo(b.costo, 'El costo'));
    if (b.bodegaNueva !== undefined && texto(b.bodegaNueva)) poner('bodega_id', await this.obtenerOCrearBodega(b.bodegaNueva));
    else if (dado(b.bodegaId)) poner('bodega_id', Number(b.bodegaId));
    if (!sets.length) throw new BadRequestException('No hay nada que cambiar.');
    return this.db.transaccion(async (client) => {
      const r = await client.query(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ANY($1::int[])`, vals);
      if (r.rowCount !== ids.length) throw new NotFoundException('Alguno de los pedidos ya no existe.');
      return { actualizados: r.rowCount };
    });
  }

  async cambiarEstado(id: number, estado: string): Promise<Pedido> {
    if (!ESTADOS_PEDIDO.includes(estado)) throw new BadRequestException('Estado no válido.');
    const r = await this.db.pool().query(`UPDATE pedidos SET estado = $2 WHERE id = $1`, [id, estado]);
    if (!r.rowCount) throw new NotFoundException('No existe ese pedido.');
    return this.obtener(id);
  }

  async eliminar(id: number): Promise<{ ok: true }> {
    const r = await this.db.pool().query(`DELETE FROM pedidos WHERE id = $1`, [id]);
    if (!r.rowCount) throw new NotFoundException('No existe ese pedido.');
    return { ok: true };
  }

  // Abono general: un solo monto que se reparte entre varios pedidos, del más barato
  // al más caro (por precio final). Cada pedido recibe como máximo lo que le falta;
  // lo que sobra pasa al siguiente. Si el monto es mayor que toda la deuda, solo se
  // reparte lo que falta y se informa el sobrante. Todo en una transacción.
  async abonoGeneral(b: { ids: number[]; monto: any; fecha?: string; nota?: string }): Promise<{ repartido: number; sobrante: number; detalle: { pedidoId: number; monto: number }[] }> {
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    if (!ids.length) throw new BadRequestException('No elegiste ningún pedido.');
    if (ids.length > 500) throw new BadRequestException('Son demasiados pedidos a la vez.');
    const monto = numeroNoNegativo(b.monto, 'El abono');
    if (monto <= 0) throw new BadRequestException('El abono tiene que ser mayor a cero.');
    const fecha = fechaOpcional(b.fecha, 'La fecha del abono') || hoyColombia();
    return this.db.transaccion(async (client) => {
      const r = await client.query(
        `SELECT p.id, p.venta, p.estado,
                COALESCE((SELECT SUM(monto) FROM pedido_pagos WHERE pedido_id = p.id), 0) AS pagado
         FROM pedidos p WHERE p.id = ANY($1::int[]) FOR UPDATE OF p`, [ids]);
      if (r.rowCount !== ids.length) throw new NotFoundException('Alguno de los pedidos ya no existe.');
      const pendientes = r.rows
        .filter((f) => f.estado !== 'cancelado' && f.estado !== 'sobrante')
        .map((f) => ({ id: f.id as number, venta: Number(f.venta), falta: Number(f.venta) - Number(f.pagado) }))
        .filter((f) => f.falta > 0)
        .sort((x, y) => x.venta - y.venta || x.id - y.id);
      if (!pendientes.length) throw new ConflictException('Esos pedidos ya están pagados completos.');
      let queda = monto;
      const detalle: { pedidoId: number; monto: number }[] = [];
      for (const p of pendientes) {
        if (queda <= 0) break;
        const parte = Math.min(queda, p.falta);
        await client.query(`INSERT INTO pedido_pagos (pedido_id, monto, fecha, nota) VALUES ($1,$2,$3,$4)`,
          [p.id, parte, fecha, texto(b.nota) || 'Abono general']);
        detalle.push({ pedidoId: p.id, monto: parte });
        queda -= parte;
      }
      return { repartido: monto - queda, sobrante: queda, detalle };
    });
  }

  async listarPagos(): Promise<PedidoPago[]> {
    const r = await this.db.pool().query(`SELECT * FROM pedido_pagos ORDER BY fecha DESC, id DESC`);
    return r.rows.map((f) => ({ id: f.id, pedidoId: f.pedido_id, monto: Number(f.monto), fecha: formatearFecha(f.fecha) as string, nota: f.nota }));
  }

  async crearPago(pedidoId: number, montoCrudo: any, fechaCruda?: string, nota?: string): Promise<PedidoPago> {
    const monto = numeroNoNegativo(montoCrudo, 'El abono');
    if (monto <= 0) throw new BadRequestException('El abono tiene que ser mayor a cero.');
    const fecha = fechaOpcional(fechaCruda, 'La fecha del abono') || hoyColombia();
    return this.db.transaccion(async (client) => {
      const p = await client.query(`SELECT venta FROM pedidos WHERE id = $1 FOR UPDATE`, [pedidoId]);
      if (!p.rowCount) throw new NotFoundException('No existe ese pedido.');
      const pagado = await client.query(`SELECT COALESCE(SUM(monto),0) AS t FROM pedido_pagos WHERE pedido_id = $1`, [pedidoId]);
      if (Number(pagado.rows[0].t) + monto > Number(p.rows[0].venta)) {
        throw new ConflictException('El abono supera lo que falta por pagar de este pedido.');
      }
      const r = await client.query(`INSERT INTO pedido_pagos (pedido_id, monto, fecha, nota) VALUES ($1,$2,$3,$4) RETURNING *`, [pedidoId, monto, fecha, texto(nota)]);
      const f = r.rows[0];
      return { id: f.id, pedidoId: f.pedido_id, monto: Number(f.monto), fecha: formatearFecha(f.fecha) as string, nota: f.nota };
    });
  }

  async eliminarPago(id: number): Promise<{ ok: true }> {
    const r = await this.db.pool().query(`DELETE FROM pedido_pagos WHERE id = $1`, [id]);
    if (!r.rowCount) throw new NotFoundException('No existe ese abono.');
    return { ok: true };
  }
}
