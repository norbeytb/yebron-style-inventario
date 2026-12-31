// clientes.controller.ts
//
// Teléfono (WhatsApp) de cada cliente. Los clientes no tienen tabla propia
// (el nombre va escrito en cada venta/pedido), así que el teléfono se guarda
// aparte, por nombre (sin importar mayúsculas), y sirve para Bajo pedido e
// Inventario propio a la vez. Todos los endpoints exigen sesión (JwtAuthGuard).

import { BadRequestException, Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './auth.guard';
import { DbService } from './db.service';
import { texto } from './utilidades';

export interface ClienteTelefono { cliente: string; telefono: string }

@Controller('clientes-telefono')
@UseGuards(JwtAuthGuard)
export class ClientesController {
  constructor(private readonly db: DbService) {}

  @Get()
  async listar(): Promise<ClienteTelefono[]> {
    const r = await this.db.pool().query(`SELECT cliente, telefono FROM clientes_telefono ORDER BY lower(cliente)`);
    return r.rows;
  }

  // Guarda (o cambia) el teléfono de un cliente. Teléfono vacío = borrarlo.
  @Put()
  async guardar(@Body() b: { cliente?: string; telefono?: string }): Promise<ClienteTelefono> {
    const cliente = texto(b?.cliente);
    if (!cliente) throw new BadRequestException('Falta el nombre del cliente.');
    const telefono = String(b?.telefono ?? '').replace(/[^\d+]/g, '');
    if (telefono.replace(/\D/g, '').length > 0 && telefono.replace(/\D/g, '').length < 7) {
      throw new BadRequestException('El teléfono parece incompleto.');
    }
    if (!telefono) {
      await this.db.pool().query(`DELETE FROM clientes_telefono WHERE lower(cliente) = lower($1)`, [cliente]);
      return { cliente, telefono: '' };
    }
    await this.db.pool().query(
      `INSERT INTO clientes_telefono (cliente, telefono) VALUES ($1, $2)
       ON CONFLICT (lower(cliente)) DO UPDATE SET telefono = EXCLUDED.telefono, cliente = EXCLUDED.cliente`,
      [cliente, telefono],
    );
    return { cliente, telefono };
  }
}
