/**
 * Escapa caracteres HTML especiales para prevenir XSS al renderizar texto externo en innerHTML.
 */
export const escaparHtml = (valor) => {
    if (valor === null || valor === undefined) {
        return '';
    }
    return String(valor)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

/**
 * Convierte un monto decimal (string o número) a entero en centavos
 * para evitar errores de punto flotante en cálculos de caja (AGENTS.md).
 */
export const convertirMontoACentavos = (valor) => {
    if (valor === null || valor === undefined || valor === '') {
        return 0;
    }

    const limpio = String(valor).trim().replace(',', '.');
    const coincidencia = limpio.match(/^(-?\d+)(?:\.(\d+))?$/);
    if (!coincidencia) {
        return 0;
    }

    const signo = coincidencia[1].startsWith('-') ? -1 : 1;
    const parteEntera = Math.abs(parseInt(coincidencia[1], 10));
    const decimalesRaw = (coincidencia[2] || '').padEnd(2, '0').slice(0, 2);
    const parteDecimal = parseInt(decimalesRaw, 10);

    return signo * (parteEntera * 100 + parteDecimal);
};

/**
 * Convierte un entero en centavos a representación decimal exacta "0.00".
 */
export const formatearCentavosADecimal = (centavos) => {
    const entero = Number.isFinite(Number(centavos)) ? Math.round(Number(centavos)) : 0;
    const signo = entero < 0 ? '-' : '';
    const absoluto = Math.abs(entero);
    const pesos = Math.floor(absoluto / 100);
    const restoCentavos = String(absoluto % 100).padStart(2, '0');
    return `${signo}${pesos}.${restoCentavos}`;
};

/**
 * Busca un producto en el catálogo local priorizando coincidencia exacta
 * de código de barras (lector HID por emulación de teclado, CA4.4)
 * y luego coincidencia parcial por nombre.
 */
export const buscarProductoPorCodigoOTexto = (catalogo = [], entrada = '') => {
    const consulta = String(entrada || '').trim();
    if (!consulta || !Array.isArray(catalogo)) {
        return null;
    }

    const porCodigoExacto = catalogo.find(
        (p) =>
            p &&
            p.codigo_barras &&
            String(p.codigo_barras).trim().toLowerCase() === consulta.toLowerCase()
    );
    if (porCodigoExacto) {
        return porCodigoExacto;
    }

    const consultaMin = consulta.toLowerCase();
    return (
        catalogo.find(
            (p) => p && p.nombre && String(p.nombre).toLowerCase().includes(consultaMin)
        ) || null
    );
};

/**
 * Agrega un producto al carrito de caja (o incrementa su cantidad si ya existe)
 * operando exclusivamente con enteros en centavos.
 */
export const agregarProductoAlCarrito = (carritoActual = [], producto, cantidad = 1) => {
    if (!producto || !producto.id) {
        return Array.isArray(carritoActual) ? [...carritoActual] : [];
    }

    const cantEntera = Math.max(1, parseInt(cantidad, 10) || 1);
    const precioCentavos = convertirMontoACentavos(
        producto.precio_venta ?? producto.precioVenta ?? '0.00'
    );

    const copia = Array.isArray(carritoActual) ? carritoActual.map((item) => ({ ...item })) : [];
    const indice = copia.findIndex((item) => Number(item.productoId) === Number(producto.id));

    if (indice >= 0) {
        copia[indice].cantidad += cantEntera;
        copia[indice].subtotalCentavos = copia[indice].cantidad * copia[indice].precioUnitarioCentavos;
        copia[indice].subtotalDecimal = formatearCentavosADecimal(copia[indice].subtotalCentavos);
    } else {
        const subtotalCentavos = cantEntera * precioCentavos;
        copia.push({
            productoId: Number(producto.id),
            nombre: producto.nombre,
            codigoBarras: producto.codigo_barras || '',
            cantidad: cantEntera,
            precioUnitarioCentavos: precioCentavos,
            precioUnitarioDecimal: formatearCentavosADecimal(precioCentavos),
            subtotalCentavos,
            subtotalDecimal: formatearCentavosADecimal(subtotalCentavos),
        });
    }

    return copia;
};

/**
 * Calcula los totales del carrito en centavos y construye el payload para POST /api/ventas/.
 */
export const calcularResumenCarrito = (carrito = []) => {
    const lista = Array.isArray(carrito) ? carrito : [];
    let totalCentavos = 0;
    let cantidadUnidades = 0;

    const itemsPayload = lista.map((item) => {
        const subtotal = Number(item.subtotalCentavos) || 0;
        const cantidad = Number(item.cantidad) || 0;
        totalCentavos += subtotal;
        cantidadUnidades += cantidad;
        return {
            producto: item.productoId,
            cantidad,
        };
    });

    return {
        totalCentavos,
        totalDecimal: formatearCentavosADecimal(totalCentavos),
        cantidadUnidades,
        itemsPayload,
    };
};

/**
 * Clasifica y da formato legible a los eventos recibidos por Socket.IO
 * para mostrarlos en el tablero en tiempo real (T3.5 y T3.6).
 */
export const formatearEventoTiempoReal = (nombreEvento, payload = {}) => {
    const marcaTiempo = payload?.emitidoEn || new Date().toISOString();

    switch (nombreEvento) {
        case 'venta.registrada': {
            const turno = payload.turnoId ?? payload.turno_caja ?? 'Local';
            const tieneTotal = payload.total !== undefined && payload.total !== null;
            const metodo = payload.metodoPago || payload.medio_pago;
            return {
                evento: nombreEvento,
                nivel: 'exito',
                titulo: `Venta #${payload.ventaId ?? '-'} registrada`,
                detalle: tieneTotal
                    ? `Total ${formatearMontoSimple(payload.total)} · Turno #${turno}${metodo ? ` (${metodo})` : ''}`
                    : `Turno #${turno} · Operación confirmada`,
                alertaMargenBajo: false,
                emitidoEn: marcaTiempo,
            };
        }
        case 'venta.anulada': {
            const turno = payload.turnoId ?? payload.turno_caja ?? 'Local';
            const tieneTotal = payload.total !== undefined && payload.total !== null;
            const motivo = String(payload.motivoAnulacion || payload.motivo_anulacion || '').trim();
            return {
                evento: nombreEvento,
                nivel: 'advertencia',
                titulo: `Venta #${payload.ventaId ?? '-'} anulada`,
                detalle: tieneTotal
                    ? `Total ${formatearMontoSimple(payload.total)} · Turno #${turno}${motivo ? ` · ${motivo}` : ''}`
                    : `Turno #${turno}${motivo ? ` · ${motivo}` : ' · Anulación confirmada'}`,
                alertaMargenBajo: false,
                emitidoEn: marcaTiempo,
            };
        }
        case 'costo.actualizado': {
            const margenPct = (Number(payload.margenNuevo ?? payload.margenBruto ?? 0) * 100).toFixed(
                1
            );
            const esCritico = Boolean(payload.alertaMargenBajo);
            return {
                evento: nombreEvento,
                nivel: esCritico ? 'peligro' : 'advertencia',
                titulo: esCritico
                    ? `Alerta de margen bajo: ${payload.nombre || 'Producto'}`
                    : `Costo actualizado: ${payload.nombre || 'Producto'}`,
                detalle: `Costo ${formatearMontoSimple(payload.costoAnterior)} -> ${formatearMontoSimple(payload.costoNuevo)} · Margen: ${margenPct}%`,
                alertaMargenBajo: esCritico,
                emitidoEn: marcaTiempo,
            };
        }
        case 'stock.bajo': {
            const stockNum = Number(String(payload.stockActual ?? 0).replace(',', '.'));
            const agotado = Number.isFinite(stockNum) && stockNum <= 0;
            return {
                evento: nombreEvento,
                nivel: agotado ? 'peligro' : 'advertencia',
                titulo: `${agotado ? 'Stock agotado' : 'Stock bajo'}: ${payload.nombre || 'Insumo'}`,
                detalle: `Disponible: ${formatearCantidadStock(payload.stockActual, payload.unidadBase)} (mínimo ${formatearCantidadStock(payload.stockMinimo, payload.unidadBase)})`,
                alertaMargenBajo: false,
                emitidoEn: marcaTiempo,
            };
        }
        case 'importacion.lista': {
            const enContingencia =
                Boolean(payload.contingencia) ||
                payload.estado === 'CONTINGENCIA' ||
                payload.estado === 'FALLIDA' ||
                payload.proveedorIa === 'contingencia' ||
                payload.proveedor_ia === 'contingencia';
            return {
                evento: nombreEvento,
                nivel: enContingencia ? 'advertencia' : 'info',
                titulo: enContingencia
                    ? 'Importación IA en modo contingencia'
                    : `Propuesta IA lista (${payload.cantidadItems ?? 0} ítems)`,
                detalle: enContingencia
                    ? `No se pudo usar la IA, revisá la configuración${payload.mensajeContingencia ? ` · ${payload.mensajeContingencia}` : ''}`
                    : `Proveedor: ${payload.proveedorDetectado || 'Sin especificar'} · Estado: ${payload.estado || 'LISTA'}`,
                alertaMargenBajo: false,
                emitidoEn: marcaTiempo,
            };
        }
        default:
            return {
                evento: nombreEvento,
                nivel: 'info',
                titulo: 'Actividad en el local',
                detalle: JSON.stringify(payload),
                alertaMargenBajo: false,
                emitidoEn: marcaTiempo,
            };
    }
};

/**
 * Contenido oficial para descargar la plantilla CSV modelo de proveedor.
 */
export const obtenerContenidoPlantillaCsv = () => {
    return [
        'insumo,cantidad,unidad,precio_total,alicuota_iva,envio',
        'Café Tostado en Grano Especial,5,kg,115000.00,21.00,4500.00',
        'Leche Entera Barista,12,l,16200.00,21.00,0.00',
        'Azúcar Orgánica,10,kg,14500.00,21.00,0.00',
        'Vasos Polipapel 8oz,100,un,12000.00,21.00,0.00',
    ].join('\n');
};

/**
 * Parsea un archivo CSV/TXT de lista de precios de proveedor soportando tanto coma (,)
 * como punto y coma (;), estándar de Excel en español.
 */
export const parsearCsvProveedor = (contenidoCsv = '') => {
    const texto = String(contenidoCsv || '').trim();
    if (!texto) {
        return {
            items: [],
            envioTotal: '0.00',
            delimitadorDetectado: ',',
            textoParaIa: '',
            origen: 'csv-directo',
            requiereIa: false,
        };
    }

    const lineas = texto
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('#'));

    if (lineas.length === 0) {
        return {
            items: [],
            envioTotal: '0.00',
            delimitadorDetectado: ',',
            textoParaIa: '',
            origen: 'csv-directo',
            requiereIa: false,
        };
    }

    const primeraLinea = lineas[0];
    const delimitador = primeraLinea.includes(';')
        ? ';'
        : primeraLinea.includes(',')
          ? ','
          : primeraLinea.includes('\t')
            ? '\t'
            : ',';

    const separarColumnas = (linea) => {
        const resultado = [];
        let actual = '';
        let enComillas = false;
        for (let i = 0; i < linea.length; i++) {
            const char = linea[i];
            if (char === '"') {
                enComillas = !enComillas;
            } else if (char === delimitador && !enComillas) {
                resultado.push(actual.trim());
                actual = '';
            } else {
                actual += char;
            }
        }
        resultado.push(actual.trim());
        return resultado;
    };

    const normalizarNumeroTexto = (val, defecto = '0.00') => {
        if (val === undefined || val === null || String(val).trim() === '') {
            return defecto;
        }
        let limpio = String(val).replace(/[$\s"]/g, '');
        if (delimitador === ';' && limpio.includes(',')) {
            limpio = limpio.replace(/\./g, '').replace(',', '.');
        } else {
            limpio = limpio.replace(',', '.');
        }
        const num = Number(limpio);
        return Number.isFinite(num) && num >= 0 ? num.toFixed(2) : defecto;
    };

    const normalizarCantidadTexto = (val) => {
        if (val === undefined || val === null || String(val).trim() === '') {
            return '1';
        }
        const limpio = String(val).replace(/["\s]/g, '').replace(',', '.');
        const num = Number(limpio);
        return Number.isFinite(num) && num > 0 ? String(num) : '1';
    };

    const colsCabecera = separarColumnas(primeraLinea).map((c) =>
        c
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
    );

    const tieneCabecera = colsCabecera.some(
        (c) =>
            c.includes('insumo') ||
            c.includes('producto') ||
            c.includes('cantidad') ||
            c.includes('precio') ||
            c.includes('costo') ||
            c.includes('importe')
    );

    const indiceInicio = tieneCabecera ? 1 : 0;
    const idxInsumo = tieneCabecera
        ? Math.max(0, colsCabecera.findIndex((c) => c.includes('insumo') || c.includes('producto') || c.includes('nombre')))
        : 0;
    const idxCantidad = tieneCabecera
        ? colsCabecera.findIndex((c) => c.includes('cant'))
        : 1;
    const idxUnidad = tieneCabecera
        ? colsCabecera.findIndex((c) => c.includes('unid'))
        : 2;
    const idxPrecio = tieneCabecera
        ? colsCabecera.findIndex(
              (c) =>
                  c.includes('precio') ||
                  c.includes('total') ||
                  c.includes('importe') ||
                  c.includes('costo') ||
                  c.includes('valor')
          )
        : 3;
    const idxAlicuota = tieneCabecera
        ? colsCabecera.findIndex((c) => c.includes('iva') || c.includes('alicuota'))
        : 4;
    const idxEnvio = tieneCabecera
        ? colsCabecera.findIndex((c) => c.includes('envio') || c.includes('flete'))
        : 5;

    const items = [];
    let envioTotalCentavos = 0;

    for (let i = indiceInicio; i < lineas.length; i++) {
        const cols = separarColumnas(lineas[i]);
        if (cols.length < 2) continue;

        const nombreInsumo = String(cols[idxInsumo >= 0 ? idxInsumo : 0] || '').trim();
        if (!nombreInsumo) continue;

        const cantidad =
            idxCantidad >= 0 ? normalizarCantidadTexto(cols[idxCantidad]) : '1';
        const unidad =
            idxUnidad >= 0
                ? String(cols[idxUnidad] || 'un')
                      .trim()
                      .toLowerCase() || 'un'
                : 'un';
        const precioTotal =
            idxPrecio >= 0 ? normalizarNumeroTexto(cols[idxPrecio], '0.00') : '0.00';
        const alicuotaIva = normalizarNumeroTexto(
            idxAlicuota >= 0 ? cols[idxAlicuota] : '21.00',
            '21.00'
        );
        const envioFila = normalizarNumeroTexto(
            idxEnvio >= 0 ? cols[idxEnvio] : '0.00',
            '0.00'
        );

        if (Number(precioTotal) <= 0) continue;

        envioTotalCentavos += convertirMontoACentavos(envioFila);

        items.push({
            nombre_insumo: nombreInsumo,
            nombreInsumo,
            cantidad,
            unidad,
            precio_total: precioTotal,
            precioTotal,
            iva_incluido: true,
            alicuota: alicuotaIva,
            alicuotaIva,
            envio: envioFila,
        });
    }

    const envioTotal = formatearCentavosADecimal(envioTotalCentavos);
    const lineasTextoIa = items.map(
        (it) => `${it.nombre_insumo} ${it.cantidad} ${it.unidad}: $${it.precio_total}`
    );
    if (envioTotalCentavos > 0) {
        lineasTextoIa.push(`Envío: $${envioTotal}`);
    }

    return {
        items,
        envioTotal,
        delimitadorDetectado: delimitador,
        textoParaIa: lineasTextoIa.join('\n'),
        origen: 'csv-directo',
        requiereIa: false,
    };
};

/**
 * Evalúa si un texto pegado o cargado corresponde a una planilla CSV/tabular compatible
 * con la importación directa CSV (100% sin IA).
 */
export const evaluarTextoComoCsvDirecto = (textoCrudo = '') => {
    const texto = String(textoCrudo || '').trim();
    if (!texto || (!texto.includes(',') && !texto.includes(';') && !texto.includes('\t'))) {
        return {
            compatible: false,
            resultado: {
                items: [],
                envioTotal: '0.00',
                delimitadorDetectado: ',',
                textoParaIa: '',
                origen: 'csv-directo',
                requiereIa: false,
            },
        };
    }

    const resultado = parsearCsvProveedor(texto);
    return {
        compatible: resultado.items.length > 0,
        resultado,
    };
};

/**
 * Extrae ítems de precios desde texto libre o CSV en el cliente cuando se requiere
 * previsualización o respaldo local ante listas pegadas manualmente.
 */
export const extraerItemsDesdeTextoLista = (textoCrudo = '') => {
    const texto = String(textoCrudo || '').trim();
    if (!texto) {
        return { items: [], envioDetectado: '0.00' };
    }

    const resultadoCsv = parsearCsvProveedor(texto);
    if (
        resultadoCsv.items.length > 0 &&
        (texto.includes(',') || texto.includes(';')) &&
        !texto.includes('$')
    ) {
        return {
            items: resultadoCsv.items.map((it) => ({
                nombreInsumo: it.nombre_insumo,
                nombre_insumo: it.nombre_insumo,
                cantidad: it.cantidad,
                unidad: it.unidad,
                precioTotal: it.precio_total,
                precio_total: it.precio_total,
                ivaIncluido: true,
                alicuota: it.alicuota || '21.00',
                confianza: '0.99',
            })),
            envioDetectado: resultadoCsv.envioTotal,
        };
    }

    const lineas = texto
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

    const normalizarMonto = (str) => {
        let s = String(str || '')
            .replace(/\$/g, '')
            .trim();
        if (s.includes('.') && s.includes(',')) {
            s = s.replace(/\./g, '').replace(',', '.');
        } else if (s.includes('.') && s.split('.').pop().length === 3) {
            s = s.replace(/\./g, '');
        } else if (s.includes(',')) {
            s = s.replace(',', '.');
        }
        const n = Number(s);
        return Number.isFinite(n) && n >= 0 ? n.toFixed(2) : '0.00';
    };

    let envioDetectado = '0.00';
    const items = [];

    for (const linea of lineas) {
        if (/(?:env[ií]o|flete)/i.test(linea)) {
            const mEnv = linea.match(/\$?\s*([\d.,]+)/);
            if (mEnv) {
                envioDetectado = normalizarMonto(mEnv[1]);
                continue;
            }
        }

        const mPrecio = linea.match(/\$\s*([\d.,]+)/) || linea.match(/:\s*([\d.,]+)\s*$/);
        if (!mPrecio) continue;

        const precioTotal = normalizarMonto(mPrecio[1]);
        if (Number(precioTotal) <= 0) continue;

        const sub = linea
            .slice(0, mPrecio.index)
            .replace(/^[-*•\s]+|[-*:\s]+$/g, '')
            .trim();
        let cantidad = '1';
        let unidad = 'un';
        let nombre = sub;

        const mCant = sub.match(
            /(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|kilo|kilos|g|gr|gramos|l|lt|litro|litros|ml|cc|un|u|unidad|unidades|docena)\b/i
        );
        if (mCant) {
            cantidad = mCant[1].replace(',', '.');
            const uRaw = mCant[2].toLowerCase();
            if (uRaw.startsWith('kil')) unidad = 'kg';
            else if (uRaw.startsWith('gr')) unidad = 'g';
            else if (uRaw.startsWith('l')) unidad = 'l';
            else if (uRaw.startsWith('u')) unidad = 'un';
            else unidad = uRaw;

            nombre = sub
                .slice(0, mCant.index)
                .replace(/(?:pack|caja|bolsa|x)\s*$/i, '')
                .replace(/^[-*•\s,]+|[-*:\s,]+$/g, '')
                .trim();
        }

        if (!nombre) nombre = sub;

        items.push({
            nombreInsumo: nombre,
            nombre_insumo: nombre,
            cantidad,
            unidad,
            precioTotal,
            precio_total: precioTotal,
            ivaIncluido: true,
            alicuota: '21.00',
            confianza: '0.98',
        });
    }

    return { items, envioDetectado };
};

export const CLAVE_COLA_VENTAS_OFFLINE = 'sapori_cola_ventas_offline';
export const CLAVE_COLA_VENTAS_RECHAZADAS = 'cafe_cola_ventas_rechazadas';

/**
 * Genera un UUID v4 usando crypto.randomUUID() con fallback determinista en estructura v4.
 */
export const generarIdOperacion = () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
};

const obtenerStorageSeguro = (storagePersonalizado = null) => {
    if (storagePersonalizado) return storagePersonalizado;
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
    return null;
};

/**
 * Obtiene la lista de ventas pendientes almacenadas en la cola offline.
 */
export const obtenerVentasOffline = (storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    if (!storage) return [];
    try {
        const crudo = storage.getItem(CLAVE_COLA_VENTAS_OFFLINE);
        if (!crudo) return [];
        const parseado = JSON.parse(crudo);
        return Array.isArray(parseado) ? parseado : [];
    } catch {
        return [];
    }
};

/**
 * Obtiene la lista de ventas offline rechazadas definitivamente (errores 4xx de validación).
 */
export const obtenerVentasRechazadasOffline = (storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    if (!storage) return [];
    try {
        const crudo = storage.getItem(CLAVE_COLA_VENTAS_RECHAZADAS);
        if (!crudo) return [];
        const parseado = JSON.parse(crudo);
        return Array.isArray(parseado) ? parseado : [];
    } catch {
        return [];
    }
};

/**
 * Encola una venta en localStorage cuando no hay conexión a internet o el backend no responde.
 * `fotoTicket` (opcional): { cajero, items: [{ nombre, cantidad, subtotalDecimal }] }.
 */
export const encolarVentaOffline = (ventaPayload, storagePersonalizado = null, fotoTicket = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    const colaActual = obtenerVentasOffline(storage);
    const payloadConId = {
        ...(ventaPayload || {}),
        id_operacion: ventaPayload?.id_operacion || generarIdOperacion(),
    };

    const registroOffline = {
        idTemporal: `OFF-${Date.now()}-${colaActual.length + 1}`,
        creadoEn: new Date().toISOString(),
        sincronizada: false,
        payload: payloadConId,
    };
    // Foto del ticket (nombres, subtotales y cajero) para poder reverlo desde Reportes.
    // Va fuera de `payload`, así no se manda al backend al sincronizar.
    if (fotoTicket) registroOffline.ticket = fotoTicket;

    const nuevaCola = [...colaActual, registroOffline];
    if (storage) {
        storage.setItem(CLAVE_COLA_VENTAS_OFFLINE, JSON.stringify(nuevaCola));
    }

    return {
        ventaEncolada: registroOffline,
        totalEnCola: nuevaCola.length,
        cola: nuevaCola,
    };
};

/**
 * Elimina una venta específica de la cola offline apenas se confirma su envío exitoso.
 */
export const eliminarVentaOffline = (idTemporal, storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    const colaActual = obtenerVentasOffline(storage);
    const nuevaCola = colaActual.filter((item) => item?.idTemporal !== idTemporal);
    if (storage) {
        if (nuevaCola.length === 0) {
            storage.removeItem(CLAVE_COLA_VENTAS_OFFLINE);
        } else {
            storage.setItem(CLAVE_COLA_VENTAS_OFFLINE, JSON.stringify(nuevaCola));
        }
    }
    return nuevaCola;
};

/**
 * Mueve una venta encolada con rechazo definitivo 4xx a una clave separada de rechazadas
 * y la elimina de la cola activa para no bloquear la sincronización del resto.
 */
export const moverVentaARechazadas = (
    itemCola,
    motivoError = '',
    statusHttp = null,
    storagePersonalizado = null
) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    const rechazadasActual = obtenerVentasRechazadasOffline(storage);
    const registroRechazado = {
        ...itemCola,
        rechazadaEn: new Date().toISOString(),
        statusHttp,
        motivoError: String(motivoError || 'Rechazada por el servidor'),
    };
    const nuevasRechazadas = [...rechazadasActual, registroRechazado];
    if (storage) {
        storage.setItem(CLAVE_COLA_VENTAS_RECHAZADAS, JSON.stringify(nuevasRechazadas));
    }
    eliminarVentaOffline(itemCola?.idTemporal, storage);
    return nuevasRechazadas;
};

/**
 * Vacía la cola de ventas offline una vez sincronizadas con el servidor.
 */
export const limpiarColaOffline = (storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    if (storage) {
        storage.removeItem(CLAVE_COLA_VENTAS_OFFLINE);
    }
    return [];
};

/**
 * Ejecuta una rutina de sincronización protegida por Web Locks API (`sync-ventas`)
 * con fallback seguro mediante flag en memoria cuando `navigator.locks` no existe.
 */
export const ejecutarSincronizacionConLock = async (
    fnSincronizacion,
    estadoLockFallback = { enCurso: false },
    locksApi = null
) => {
    const locks =
        locksApi ??
        (typeof navigator !== 'undefined' && navigator?.locks ? navigator.locks : null);

    if (locks && typeof locks.request === 'function') {
        return locks.request('sync-ventas', { ifAvailable: true }, async (lock) => {
            if (!lock) {
                return { omitidoPorLock: true };
            }
            return fnSincronizacion();
        });
    }

    if (estadoLockFallback.enCurso) {
        return { omitidoPorLock: true };
    }

    estadoLockFallback.enCurso = true;
    try {
        return await fnSincronizacion();
    } finally {
        estadoLockFallback.enCurso = false;
    }
};

/**
 * Determina el turno_caja para sincronizar una venta offline:
 * conserva el turno original guardado en el ítem si sigue ABIERTO,
 * o usa el turno abierto del propio usuario actual sin pisar con el turno de otro cajero.
 */
export const resolverTurnoParaVentaOffline = ({
    turnoOriginalId = null,
    listaTurnos = [],
    turnoActivo = null,
    usuario = null,
} = {}) => {
    const miId = Number(usuario?.id || 0);
    const esDuenioOEncargado = ['DUENIO', 'ENCARGADO'].includes(
        String(usuario?.rol || '').toUpperCase()
    );
    const turnos = Array.isArray(listaTurnos) ? listaTurnos : [];

    const turnoPropioAbierto = turnos.find(
        (t) => t && t.estado === 'ABIERTO' && (miId > 0 ? Number(t.usuario) === miId : true)
    );

    if (turnoOriginalId !== null && turnoOriginalId !== undefined && Number(turnoOriginalId) > 0) {
        const idBuscado = Number(turnoOriginalId);
        if (turnos.length > 0) {
            const turnoOriginal = turnos.find((t) => Number(t.id) === idBuscado);
            if (
                turnoOriginal &&
                turnoOriginal.estado === 'ABIERTO' &&
                (Number(turnoOriginal.usuario) === miId || esDuenioOEncargado)
            ) {
                return turnoOriginal.id;
            }
            return turnoPropioAbierto ? turnoPropioAbierto.id : null;
        }

        if (
            turnoActivo &&
            turnoActivo.estado === 'ABIERTO' &&
            Number(turnoActivo.id) === idBuscado &&
            (!turnoActivo.usuario || Number(turnoActivo.usuario) === miId || esDuenioOEncargado)
        ) {
            return turnoActivo.id;
        }
    }

    if (turnoPropioAbierto) {
        return turnoPropioAbierto.id;
    }

    if (
        turnoActivo &&
        turnoActivo.estado === 'ABIERTO' &&
        (!turnoActivo.usuario || Number(turnoActivo.usuario) === miId)
    ) {
        return turnoActivo.id;
    }

    return null;
};

/**
 * Procesa los ítems de la cola offline contra POST /api/ventas/:
 * - Envía origen: 'offline' e id_operacion para garantizar idempotencia.
 * - Errores 4xx definitivos (excepto 401/408/429) mueven el ítem a cafe_cola_ventas_rechazadas.
 * - Errores de red, 5xx o 401/408/429 interrumpen la cola para reintentar luego.
 */
export const procesarColaVentasOffline = async ({
    fetchFn,
    djangoUrl,
    tokenJwt,
    usuario = null,
    turnoActivo = null,
    listaTurnos = [],
    storage = null,
    onItemSincronizado = null,
    onItemRechazado = null,
} = {}) => {
    const cola = obtenerVentasOffline(storage);
    let sincronizadas = 0;
    let rechazadas = 0;
    let sinTurnoAbierto = false;
    let interrumpidoPorRedOServidor = false;

    for (const itemCola of cola) {
        const raw = itemCola.payload || {};
        const itemsRaw = raw.items_entrada || raw.items || [];
        const medioPago = raw.medio_pago || raw.metodo_pago || 'EFECTIVO';

        let itemsMapeados = [];
        let errorMapeo = '';
        try {
            itemsMapeados = itemsRaw.map((it) => {
                const prodId = Number(it.producto || it.producto_id || it.id);
                if (!Number.isInteger(prodId) || prodId <= 0) {
                    throw new Error('Una venta guardada sin internet tiene un producto que no es válido.');
                }
                const itemObj = {
                    producto: prodId,
                    producto_id: prodId,
                    cantidad: String(it.cantidad || 1),
                };
                if (it.precio_unitario && Number(it.precio_unitario) > 0) {
                    itemObj.precio_unitario = String(it.precio_unitario);
                }
                return itemObj;
            });
        } catch (errItem) {
            errorMapeo = errItem.message;
        }

        if (errorMapeo || itemsMapeados.length === 0) {
            const motivo = errorMapeo || 'Una venta guardada sin internet no tiene productos válidos.';
            moverVentaARechazadas(itemCola, motivo, 400, storage);
            rechazadas += 1;
            if (typeof onItemRechazado === 'function') onItemRechazado(itemCola, motivo, 400);
            continue;
        }

        const turnoParaVenta = resolverTurnoParaVentaOffline({
            turnoOriginalId: raw.turno_caja,
            listaTurnos,
            turnoActivo,
            usuario,
        });

        if (!turnoParaVenta) {
            sinTurnoAbierto = true;
            break;
        }

        const payloadNormalizado = {
            turno_caja: turnoParaVenta,
            medio_pago: String(medioPago).toUpperCase(),
            origen: 'offline',
            id_operacion: raw.id_operacion || generarIdOperacion(),
            items: itemsMapeados,
            items_entrada: itemsMapeados,
        };

        try {
            const res = await fetchFn(`${djangoUrl}/api/ventas/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${tokenJwt}`,
                },
                body: JSON.stringify(payloadNormalizado),
            });

            if (res.ok) {
                sincronizadas += 1;
                eliminarVentaOffline(itemCola.idTemporal, storage);
                if (typeof onItemSincronizado === 'function') onItemSincronizado(itemCola);
            } else {
                const esErrorClienteDefinitivo =
                    res.status >= 400 &&
                    res.status < 500 &&
                    ![401, 408, 429].includes(res.status);

                if (esErrorClienteDefinitivo) {
                    let mensajeApi = '';
                    try {
                        const errBody = await res.json();
                        mensajeApi = errBody?.mensaje || errBody?.detail || '';
                    } catch {
                        // Mantener motivo por defecto
                    }
                    const motivo = mensajeErrorParaUsuario(res.status, mensajeApi);
                    moverVentaARechazadas(itemCola, motivo, res.status, storage);
                    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                        console.warn('Venta offline rechazada por servidor:', res.status, mensajeApi);
                    }
                    rechazadas += 1;
                    if (typeof onItemRechazado === 'function') {
                        onItemRechazado(itemCola, motivo, res.status);
                    }
                } else {
                    interrumpidoPorRedOServidor = true;
                    break;
                }
            }
        } catch {
            interrumpidoPorRedOServidor = true;
            break;
        }
    }

    return {
        sincronizadas,
        rechazadas,
        restantes: obtenerVentasOffline(storage).length,
        sinTurnoAbierto,
        interrumpidoPorRedOServidor,
    };
};

/**
 * Formatea una fecha Date a 'YYYY-MM-DD' usando la zona horaria local.
 */
/**
 * Mientras se escribe una fecha en el filtro: deja solo dígitos y agrega las barras
 * (ej. "17102026" -> "17/10/2026").
 */
export const formatearEntradaFecha = (texto = '') => {
    const digitos = String(texto ?? '').replace(/\D/g, '').slice(0, 8);
    if (digitos.length <= 2) return digitos;
    if (digitos.length <= 4) return `${digitos.slice(0, 2)}/${digitos.slice(2)}`;
    return `${digitos.slice(0, 2)}/${digitos.slice(2, 4)}/${digitos.slice(4)}`;
};

/**
 * Convierte "dd/mm/aaaa" a "aaaa-mm-dd". Devuelve '' si está vacío y null si la fecha
 * está incompleta o no existe (ej. 31/02/2026).
 */
export const fechaTextoAIso = (texto = '') => {
    const limpio = String(texto ?? '').trim();
    if (!limpio) return '';
    const m = limpio.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const [, dia, mes, anio] = m;
    const fecha = new Date(Number(anio), Number(mes) - 1, Number(dia));
    if (
        fecha.getFullYear() !== Number(anio)
        || fecha.getMonth() !== Number(mes) - 1
        || fecha.getDate() !== Number(dia)
    ) {
        return null;
    }
    return `${anio}-${mes}-${dia}`;
};

/** Convierte "aaaa-mm-dd" a "dd/mm/aaaa" (o '' si no es una fecha válida). */
export const fechaIsoATexto = (iso = '') => {
    const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

export const formatearFechaLocalInput = (fecha = new Date()) => {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    if (Number.isNaN(d.getTime())) return '';
    const anio = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
};

export const ANIO_MINIMO_FILTRO_REPORTES = 2000;
export const ANIO_MAXIMO_FILTRO_REPORTES = 2100;

const parsearFechaSoloDiaLocal = (valor, esFin = false) => {
    const match = String(valor || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const anio = Number(match[1]);
    const mes = Number(match[2]) - 1;
    const dia = Number(match[3]);
    const d = esFin
        ? new Date(anio, mes, dia, 23, 59, 59, 999)
        : new Date(anio, mes, dia, 0, 0, 0, 0);
    d.setFullYear(anio);
    if (
        Number.isNaN(d.getTime()) ||
        d.getFullYear() !== anio ||
        d.getMonth() !== mes ||
        d.getDate() !== dia
    ) {
        return null;
    }
    return d.getTime();
};

/**
 * Valida que el rango [fechaDesde, fechaHasta] sea consistente (YYYY-MM-DD,
 * año entre 2000 y 2100 y desde <= hasta). Acepta fechas vacías para historial completo.
 */
export const validarRangoFechas = (fechaDesde = '', fechaHasta = '') => {
    const desde = String(fechaDesde ?? '').trim();
    const hasta = String(fechaHasta ?? '').trim();

    if (desde) {
        if (parsearFechaSoloDiaLocal(desde, false) === null) {
            return { valido: false, mensaje: 'La fecha "Desde" no tiene un formato válido.' };
        }
        const anioDesde = Number(desde.slice(0, 4));
        if (anioDesde < ANIO_MINIMO_FILTRO_REPORTES || anioDesde > ANIO_MAXIMO_FILTRO_REPORTES) {
            return {
                valido: false,
                mensaje: `El año de la fecha "Desde" debe estar entre ${ANIO_MINIMO_FILTRO_REPORTES} y ${ANIO_MAXIMO_FILTRO_REPORTES}.`,
            };
        }
    }
    if (hasta) {
        if (parsearFechaSoloDiaLocal(hasta, true) === null) {
            return { valido: false, mensaje: 'La fecha "Hasta" no tiene un formato válido.' };
        }
        const anioHasta = Number(hasta.slice(0, 4));
        if (anioHasta < ANIO_MINIMO_FILTRO_REPORTES || anioHasta > ANIO_MAXIMO_FILTRO_REPORTES) {
            return {
                valido: false,
                mensaje: `El año de la fecha "Hasta" debe estar entre ${ANIO_MINIMO_FILTRO_REPORTES} y ${ANIO_MAXIMO_FILTRO_REPORTES}.`,
            };
        }
    }
    if (desde && hasta && desde > hasta) {
        return {
            valido: false,
            mensaje: 'La fecha "Desde" no puede ser posterior a la fecha "Hasta".',
        };
    }
    return { valido: true, mensaje: '' };
};

/**
 * Genera el siguiente identificador monotónico para descartar respuestas asíncronas obsoletas.
 */
export const siguienteIdCarga = (idActual = 0) => {
    const numero = Number(idActual);
    if (!Number.isFinite(numero) || numero < 0) {
        return 1;
    }
    return Math.floor(numero) + 1;
};

/**
 * Indica si una respuesta asíncrona corresponde a la carga más reciente todavía vigente.
 */
export const esCargaVigente = (idCargaRespuesta, idCargaActual) => {
    const respuesta = Number(idCargaRespuesta);
    const actual = Number(idCargaActual);
    return Number.isFinite(respuesta) && Number.isFinite(actual) && respuesta > 0 && respuesta === actual;
};

/**
 * Determina de forma inclusiva si un timestamp ISO o YYYY-MM-DD cae dentro de [fechaDesde, fechaHasta].
 */
export const estaFechaEnRango = (fechaValor, fechaDesde = '', fechaHasta = '') => {
    const desde = String(fechaDesde || '').trim();
    const hasta = String(fechaHasta || '').trim();
    if (!desde && !hasta) return true;
    if (!fechaValor) return false;

    const texto = String(fechaValor).trim();
    let ms = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
        const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        ms = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0).getTime();
    } else {
        ms = new Date(texto).getTime();
    }
    if (Number.isNaN(ms)) return false;

    if (desde) {
        const inicioMs = parsearFechaSoloDiaLocal(desde, false);
        if (inicioMs !== null && ms < inicioMs) return false;
    }
    if (hasta) {
        const finMs = parsearFechaSoloDiaLocal(hasta, true);
        if (finMs !== null && ms > finMs) return false;
    }
    return true;
};

/**
 * Filtra una lista de registros locales/offline por rango de fechas usando uno o varios campos candidatos.
 */
export const filtrarRegistrosPorRangoFechas = (
    registros = [],
    camposFecha = 'fecha',
    fechaDesde = '',
    fechaHasta = ''
) => {
    const lista = Array.isArray(registros) ? registros : [];
    const desde = String(fechaDesde || '').trim();
    const hasta = String(fechaHasta || '').trim();
    if (!desde && !hasta) return [...lista];

    const campos = Array.isArray(camposFecha) ? camposFecha : [camposFecha];
    return lista.filter((item) => {
        if (!item || typeof item !== 'object') return false;
        const valor = campos.map((c) => item[c]).find((v) => v !== null && v !== undefined && v !== '');
        return estaFechaEnRango(valor, desde, hasta);
    });
};

/**
 * Construye query string con fecha_desde, fecha_hasta y parámetros adicionales sin omitir compatibilidad.
 */
export const construirQueryRangoFechas = (fechaDesde = '', fechaHasta = '', paramsExtra = {}) => {
    const params = new URLSearchParams();
    const desde = String(fechaDesde || '').trim();
    const hasta = String(fechaHasta || '').trim();

    if (desde) params.set('fecha_desde', desde);
    if (hasta) params.set('fecha_hasta', hasta);

    if (paramsExtra && typeof paramsExtra === 'object') {
        for (const [clave, valor] of Object.entries(paramsExtra)) {
            if (valor !== undefined && valor !== null && String(valor) !== '') {
                params.set(clave, String(valor));
            }
        }
    }
    return params.toString();
};

const formatearMontoSimple = (valor) => {
    const num = Number(valor);
    if (!Number.isFinite(num)) return '-';
    return `$ ${num.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Una venta se puede anular solo si sigue EMITIDA y su turno de caja está abierto
 * (misma regla que apps/ventas/services.anular_venta). Si el backend no informa el
 * turno, no se ofrece el botón: es preferible ocultarlo a mostrar uno que falle.
 */
export const esVentaAnulable = (venta) => {
    if (!venta || venta.id === undefined || venta.id === null) return false;
    const estado = String(venta.estado || '').toUpperCase();
    const turnoEstado = String(venta.turno_estado || '').toUpperCase();
    return estado === 'EMITIDA' && turnoEstado === 'ABIERTO';
};

/** Combina la regla del ticket con el permiso del usuario (ventas.anular_ticket). */
export const puedeAnularVenta = (usuario, venta) =>
    usuarioTienePermiso(usuario, 'ventas.anular_ticket') && esVentaAnulable(venta);

/** Para la tabla de Reportes: fila de venta del servidor, anulable y usuario con permiso. */
export const registroMuestraBotonAnular = (usuario, registro) =>
    Boolean(registro)
    && registro.categoria === 'venta'
    && registro.anulable === true
    && registro.ventaId !== undefined
    && registro.ventaId !== null
    && usuarioTienePermiso(usuario, 'ventas.anular_ticket');

export const LARGO_MAXIMO_MOTIVO_ANULACION = 255;

/** Valida el motivo que se pide en el modal antes de llamar a /anular/. */
export const validarMotivoAnulacion = (motivo) => {
    const texto = String(motivo ?? '').trim();
    if (texto.length < 3) {
        return { valido: false, motivo: texto, mensaje: 'Escribí el motivo de la anulación (al menos 3 letras).' };
    }
    if (texto.length > LARGO_MAXIMO_MOTIVO_ANULACION) {
        return {
            valido: false,
            motivo: texto,
            mensaje: `El motivo puede tener hasta ${LARGO_MAXIMO_MOTIVO_ANULACION} caracteres.`,
        };
    }
    return { valido: true, motivo: texto, mensaje: '' };
};

// El ticket muestra el IVA (21%) incluido en el total; se calcula en centavos para no arrastrar float.
export const calcularIvaIncluidoCentavos = (totalCentavos) => Math.round(totalCentavos - totalCentavos / 1.21);

const centavosODecimalNulo = (centavos) => (centavos === null ? null : formatearCentavosADecimal(centavos));

/**
 * Arma los datos del ticket térmico a partir de una fila de venta del historial de Reportes
 * (registro.ticketFuente, que guarda unificarTrazabilidadRegistros).
 * - tipo 'servidor': venta de GET /api/ventas/ (puede venir anulada). Si el usuario no tiene
 *   permiso para ver montos, el backend manda total y precios en null: el ticket los deja en null.
 * - tipo 'offline': venta todavía en la cola local. Usa la foto del ticket guardada al cobrar;
 *   si no la tiene (ventas encoladas antes de este cambio), busca nombre y precio en el catálogo.
 * Devuelve null si el registro no es una venta.
 */
export const armarTicketDesdeRegistroHistorial = (registro, catalogo = []) => {
    const fuente = registro?.ticketFuente;
    if (!fuente || !fuente.venta) return null;
    const venta = fuente.venta;

    if (fuente.tipo === 'offline') {
        const foto = venta.ticket || null;
        const payload = venta.payload || {};
        const lista = Array.isArray(catalogo) ? catalogo : [];
        let items;
        if (foto && Array.isArray(foto.items)) {
            items = foto.items.map((it) => ({
                descripcion: `${Number(it.cantidad) || 1}x ${it.nombre || 'Producto'}`,
                subtotalCentavos: convertirMontoACentavos(it.subtotalDecimal),
            }));
        } else {
            const itemsPayload = payload.items_entrada || payload.items || [];
            items = itemsPayload.map((it) => {
                const prodId = Number(it.producto_id ?? it.producto);
                const prod = lista.find((p) => Number(p?.id) === prodId);
                const cantidad = Number(it.cantidad) || 1;
                const precioCentavos = convertirMontoACentavos(
                    it.precio_unitario ?? prod?.precio_venta ?? prod?.precioVenta ?? '0'
                );
                return {
                    descripcion: `${cantidad}x ${prod?.nombre || `Prod #${prodId}`}`,
                    subtotalCentavos: Math.round(cantidad * precioCentavos),
                };
            });
        }
        const totalCentavos = items.reduce((acc, it) => acc + it.subtotalCentavos, 0);
        return {
            numero: String(venta.idTemporal || '-'),
            fechaIso: venta.creadoEn || '',
            cajero: foto?.cajero || '-',
            turno: payload.turno_caja ? `#${payload.turno_caja}` : '-',
            items: items.map((it) => ({
                descripcion: it.descripcion,
                subtotalDecimal: formatearCentavosADecimal(it.subtotalCentavos),
            })),
            totalDecimal: formatearCentavosADecimal(totalCentavos),
            ivaDecimal: formatearCentavosADecimal(calcularIvaIncluidoCentavos(totalCentavos)),
            medioPago: payload.medio_pago || payload.metodo_pago || 'EFECTIVO',
            offline: true,
            anulada: false,
            motivoAnulacion: '',
        };
    }

    const montosOcultos = venta.total === null || venta.total === undefined;
    const totalCentavos = montosOcultos ? null : convertirMontoACentavos(venta.total);
    const items = (Array.isArray(venta.items) ? venta.items : []).map((it) => {
        const cantidad = Number(it.cantidad) || 1;
        const sinPrecio = montosOcultos || it.precio_unitario === null || it.precio_unitario === undefined;
        return {
            descripcion: `${cantidad}x ${it.producto_nombre || `Prod #${it.producto}`}`,
            subtotalDecimal: sinPrecio
                ? null
                : formatearCentavosADecimal(Math.round(cantidad * convertirMontoACentavos(it.precio_unitario))),
        };
    });
    const anulada = String(venta.estado || 'EMITIDA').toUpperCase() === 'ANULADA';
    return {
        numero: `#${String(venta.id).padStart(4, '0')}`,
        fechaIso: venta.fecha || venta.creado_en || '',
        cajero: venta.usuario_nombre || '-',
        turno: venta.turno_caja ? `#${venta.turno_caja}` : '-',
        items,
        totalDecimal: centavosODecimalNulo(totalCentavos),
        ivaDecimal: totalCentavos === null ? null : formatearCentavosADecimal(calcularIvaIncluidoCentavos(totalCentavos)),
        medioPago: venta.medio_pago || null,
        offline: false,
        anulada,
        motivoAnulacion: anulada ? String(venta.motivo_anulacion || '').trim() : '',
    };
};

/**
 * Unifica y ordena cronológicamente Ventas, Movimientos de Stock (o Compras fallback),
 * Cierres de Caja y Ventas Offline pendientes dentro del rango de fechas seleccionado.
 */
export const unificarTrazabilidadRegistros = ({
    ventas = [],
    movimientosStock = [],
    comprasFallback = [],
    cierresCaja = [],
    ventasOffline = [],
    fechaDesde = '',
    fechaHasta = '',
} = {}) => {
    const ventasFiltradas = filtrarRegistrosPorRangoFechas(ventas, 'fecha', fechaDesde, fechaHasta);
    const ventasOfflineFiltradas = filtrarRegistrosPorRangoFechas(
        ventasOffline,
        ['creadoEn', 'fecha'],
        fechaDesde,
        fechaHasta
    );

    const fuenteStock = Array.isArray(movimientosStock) && movimientosStock.length > 0
        ? movimientosStock
        : (Array.isArray(comprasFallback)
            ? comprasFallback.map((c) => ({
                id: `compra-${c.id}`,
                fecha: c.fecha,
                tipo: 'INGRESO',
                subtipo: 'COMPRA',
                insumo_nombre: c.insumo_nombre || `Insumo #${c.insumo}`,
                cantidad: c.cantidad,
                unidad: c.unidad,
                monto: c.precio_total,
                detalle: `Compra a ${c.proveedor_nombre || 'Proveedor'}`,
                usuario_nombre: 'Gerencia / Compras',
            }))
            : []);
    const stockFiltrado = filtrarRegistrosPorRangoFechas(
        fuenteStock,
        'fecha',
        fechaDesde,
        fechaHasta
    );

    const cierresFiltrados = filtrarRegistrosPorRangoFechas(
        cierresCaja,
        ['cierre', 'apertura'],
        fechaDesde,
        fechaHasta
    );

    const registros = [];

    for (const v of ventasFiltradas) {
        const items = Array.isArray(v.items) ? v.items : [];
        const resumenItems = items.length > 0
            ? items.map((it) => `${Number(it.cantidad || 1)}x ${it.producto_nombre || `Prod #${it.producto}`}`).join(', ')
            : 'Ticket de mostrador';
        const medio = v.medio_pago ? ` · ${v.medio_pago}` : '';
        const esAnulada = String(v.estado || 'EMITIDA').toUpperCase() === 'ANULADA';
        const etiquetaBase = v.origen === 'offline' ? 'Venta (sin internet)' : 'Venta';
        const motivoTexto = esAnulada && v.motivo_anulacion ? ` · Anulada: ${v.motivo_anulacion}` : '';
        let montoTexto = 'Confidencial';
        if (v.total !== null && v.total !== undefined) {
            const montoFormateado = formatearMontoSimple(v.total);
            montoTexto = esAnulada ? `${montoFormateado} (Anulada)` : montoFormateado;
        }
        registros.push({
            id: `venta-${v.id}`,
            ventaId: v.id,
            anulable: esVentaAnulable(v),
            categoria: 'venta',
            fechaIso: v.fecha || v.creado_en || '',
            tipoEtiqueta: esAnulada ? `${etiquetaBase} · Anulada` : etiquetaBase,
            nivelBadge: esAnulada ? 'peligro' : 'exito',
            detalle: `Ticket #${v.id}${medio} · ${resumenItems}${motivoTexto}`,
            montoCantidad: montoTexto,
            responsable: v.usuario_nombre || (v.turno_caja ? `Turno #${v.turno_caja}` : 'Mostrador'),
            ticketFuente: { tipo: 'servidor', venta: v },
        });
    }

    for (const vo of ventasOfflineFiltradas) {
        const payload = vo.payload || {};
        const items = payload.items_entrada || payload.items || [];
        const cantItems = items.reduce((acc, it) => acc + (Number(it.cantidad) || 1), 0);
        registros.push({
            id: `offline-${vo.idTemporal || vo.creadoEn}`,
            categoria: 'venta',
            fechaIso: vo.creadoEn || '',
            tipoEtiqueta: 'Venta (pendiente de envío)',
            nivelBadge: 'advertencia',
            detalle: `Pendiente sync (${payload.medio_pago || 'EFECTIVO'}) · ${cantItems} unidad(es)`,
            montoCantidad: 'Pendiente sync',
            responsable: 'Terminal Local',
            ticketFuente: { tipo: 'offline', venta: vo },
        });
    }

    for (const m of stockFiltrado) {
        const esIngreso = String(m.tipo || '').toUpperCase() === 'INGRESO';
        const signo = esIngreso ? '+' : '-';
        const cantNum = Number(m.cantidad || 0);
        const cantStr = Number.isFinite(cantNum)
            ? `${signo}${cantNum.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${m.unidad || m.unidad_base || ''}`.trim()
            : `${signo}${m.cantidad || 0} ${m.unidad || ''}`.trim();
        const montoTexto = m.monto !== null && m.monto !== undefined
            ? ` (${formatearMontoSimple(m.monto)})`
            : '';

        registros.push({
            id: `stock-${m.id}`,
            categoria: 'stock',
            fechaIso: m.fecha || '',
            tipoEtiqueta: esIngreso ? 'Insumos · Ingreso' : 'Insumos · Consumo',
            nivelBadge: esIngreso ? 'info' : 'advertencia',
            detalle: `${m.insumo_nombre || 'Insumo'} · ${m.detalle || m.subtipo || 'Movimiento'}`,
            montoCantidad: `${cantStr}${montoTexto}`,
            responsable: m.usuario_nombre || 'Sistema',
        });
    }

    for (const t of cierresFiltrados) {
        const esCerrado = t.estado === 'CERRADO' || Boolean(t.cierre);
        const fechaTurno = t.cierre || t.apertura || '';
        const difNum = t.diferencia !== null && t.diferencia !== undefined ? Number(t.diferencia) : null;
        let difTexto = 'En curso';
        let nivel = 'info';
        if (esCerrado && difNum !== null) {
            if (difNum > 0) {
                difTexto = `Sobrante +${formatearMontoSimple(difNum)}`;
                nivel = 'exito';
            } else if (difNum < 0) {
                difTexto = `Faltante ${formatearMontoSimple(difNum)}`;
                nivel = 'peligro';
            } else {
                difTexto = 'Arqueo exacto ($ 0,00)';
                nivel = 'exito';
            }
        }
        const montoCaja = esCerrado
            ? (t.efectivo_contado !== null && t.efectivo_contado !== undefined
                ? `Declarado: ${formatearMontoSimple(t.efectivo_contado)}`
                : 'Cerrado')
            : (t.efectivo_inicial !== null && t.efectivo_inicial !== undefined
                ? `Fondo: ${formatearMontoSimple(t.efectivo_inicial)}`
                : 'Abierto');

        registros.push({
            id: `caja-${t.id}`,
            categoria: 'caja',
            fechaIso: fechaTurno,
            tipoEtiqueta: esCerrado ? 'Cierre de Caja' : 'Turno Abierto',
            nivelBadge: nivel,
            detalle: `Turno #${t.id} · ${difTexto} (${t.cantidad_tickets ?? 0} tickets)`,
            montoCantidad: montoCaja,
            responsable: t.usuario_nombre || 'Operador',
        });
    }

    registros.sort((a, b) => {
        const ta = new Date(a.fechaIso).getTime() || 0;
        const tb = new Date(b.fechaIso).getTime() || 0;
        return tb - ta;
    });

    const conteos = {
        total: registros.length,
        ventas: ventasFiltradas.length + ventasOfflineFiltradas.length,
        stock: stockFiltrado.length,
        caja: cierresFiltrados.length,
    };

    return { registros, conteos };
};

export const MENSAJE_IA_NO_DISPONIBLE = 'No se pudo usar la IA, revisá la configuración';

/**
 * Evalúa el estado visual de una importación de precios IA sin disfrazar
 * respuestas de contingencia o errores de red como propuestas válidas de IA.
 */
export const evaluarEstadoImportacionIA = (doc = null) => {
    if (!doc || typeof doc !== 'object') {
        return {
            estadoVisual: 'contingencia',
            esContingencia: true,
            enProceso: false,
            mensajePrincipal: MENSAJE_IA_NO_DISPONIBLE,
            detalleTecnico: 'No se recibió respuesta del servicio de importación.',
            advertencias: [],
            sugerenciaAlternativa:
                'Podés usar la Importación directa CSV (sin IA) desde la previsualización de CSV o registrar la compra de forma manual.',
            puedeAprobar: false,
        };
    }

    const estado = String(doc.estado || '').toUpperCase();
    const proveedorIa = doc.proveedorIa ?? doc.proveedor_ia ?? null;
    const esContingencia =
        Boolean(doc.contingencia) ||
        estado === 'CONTINGENCIA' ||
        estado === 'FALLIDA' ||
        proveedorIa === 'contingencia';

    const enProceso = !esContingencia && (estado === 'PENDIENTE' || estado === 'PROCESANDO');

    const salida = doc.salida || {};
    const items = Array.isArray(salida.items)
        ? salida.items
        : Array.isArray(doc.items)
          ? doc.items
          : [];

    const advertenciasCrudas = [
        ...(Array.isArray(doc.advertencias) ? doc.advertencias : []),
        ...(Array.isArray(salida.advertencias) ? salida.advertencias : []),
    ]
        .map((a) => String(a || '').trim())
        .filter(Boolean);
    const advertencias = [...new Set(advertenciasCrudas)];

    const detalleCrudo =
        doc.mensajeContingencia ||
        doc.mensaje_contingencia ||
        doc.mensajeError ||
        doc.error ||
        '';
    const detalleTecnico = String(detalleCrudo || '').trim();

    if (esContingencia) {
        return {
            estadoVisual: 'contingencia',
            esContingencia: true,
            enProceso: false,
            mensajePrincipal: MENSAJE_IA_NO_DISPONIBLE,
            detalleTecnico,
            advertencias,
            sugerenciaAlternativa:
                'No se generó ninguna propuesta con IA. Podés usar la Importación directa CSV (sin IA) o registrar la compra de forma manual.',
            puedeAprobar: false,
        };
    }

    if (enProceso) {
        return {
            estadoVisual: 'procesando',
            esContingencia: false,
            enProceso: true,
            mensajePrincipal: 'Analizando con IA...',
            detalleTecnico: 'Consultando el servicio de IA para extraer insumos y precios.',
            advertencias: [],
            sugerenciaAlternativa: '',
            puedeAprobar: false,
        };
    }

    const tieneIdServidor = Boolean(doc._id && !String(doc._id).startsWith('local-'));
    return {
        estadoVisual: 'lista',
        esContingencia: false,
        enProceso: false,
        mensajePrincipal: 'Propuesta generada por IA lista para revisión',
        detalleTecnico: '',
        advertencias,
        sugerenciaAlternativa: '',
        puedeAprobar: tieneIdServidor && items.length > 0,
    };
};

/**
 * Evalúa la respuesta del endpoint /v1/resumen-semanal (Consultor IA)
 * diferenciando una respuesta real de IA del modo contingencia.
 */
export const evaluarEstadoResumenIA = (respuestaAi = null, errorRed = null) => {
    if (errorRed || !respuestaAi || typeof respuestaAi !== 'object') {
        const msgError =
            typeof errorRed === 'string'
                ? errorRed
                : errorRed?.message || 'No se pudo comunicar con el servicio de IA.';
        return {
            esContingencia: true,
            mensajePrincipal: MENSAJE_IA_NO_DISPONIBLE,
            detalleTecnico: msgError,
            advertencias: msgError ? [msgError] : [],
            dictamenIa: '',
            productosDestacados: [],
            sugerenciasRotacion: [],
            alertasCostos: [],
        };
    }

    const proveedorIa = respuestaAi.proveedor_ia ?? respuestaAi.proveedorIa ?? null;
    const esContingencia =
        Boolean(respuestaAi.contingencia) || proveedorIa === 'contingencia';

    const advertenciasCrudas = [
        ...(Array.isArray(respuestaAi.advertencias) ? respuestaAi.advertencias : []),
        ...(esContingencia && Array.isArray(respuestaAi.alertas_costos)
            ? respuestaAi.alertas_costos
            : []),
    ]
        .map((a) => String(a || '').trim())
        .filter(Boolean);
    const advertencias = [...new Set(advertenciasCrudas)];

    const detalleTecnico = String(
        respuestaAi.mensaje_contingencia || respuestaAi.mensajeContingencia || ''
    ).trim();

    if (esContingencia) {
        return {
            esContingencia: true,
            mensajePrincipal: MENSAJE_IA_NO_DISPONIBLE,
            detalleTecnico,
            advertencias,
            dictamenIa: '',
            productosDestacados: [],
            sugerenciasRotacion: [],
            alertasCostos: [],
        };
    }

    return {
        esContingencia: false,
        mensajePrincipal: '',
        detalleTecnico: '',
        advertencias: [],
        dictamenIa: String(respuestaAi.resumen_ejecutivo || '').trim(),
        productosDestacados: Array.isArray(respuestaAi.productos_destacados)
            ? respuestaAi.productos_destacados
            : [],
        sugerenciasRotacion: Array.isArray(respuestaAi.sugerencias_rotacion)
            ? respuestaAi.sugerencias_rotacion
            : [],
        alertasCostos: Array.isArray(respuestaAi.alertas_costos)
            ? respuestaAi.alertas_costos
            : [],
    };
};

export const MENSAJE_PDF_ESCANEADO =
    'El PDF parece ser una imagen escaneada sin texto seleccionable. Convertilo a texto/CSV o usá un PDF con texto.';

/**
 * Determina si un archivo seleccionado corresponde a un documento PDF por extensión o MIME type.
 */
export const esArchivoPdf = (archivo) => {
    if (!archivo) return false;
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    return tipo === 'application/pdf' || nombre.endsWith('.pdf');
};

/**
 * Reconstruye líneas legibles a partir de los items devueltos por pdf.js `page.getTextContent()`,
 * agrupando fragmentos por coordenada Y y ordenándolos por coordenada X para preservar
 * la estructura de renglones (`insumo - precio - unidad`).
 */
export const reconstruirLineasDeItemsPdf = (items = []) => {
    if (!Array.isArray(items) || items.length === 0) {
        return '';
    }

    const filas = [];
    const TOLERANCIA_Y = 2.5;

    for (const item of items) {
        if (!item || typeof item.str !== 'string') continue;
        const textoCrudo = item.str;
        if (!textoCrudo.trim()) continue;

        const x = Array.isArray(item.transform) ? Number(item.transform[4] ?? 0) : 0;
        const y = Array.isArray(item.transform) ? Number(item.transform[5] ?? 0) : 0;
        const width = Number(item.width ?? 0);

        let fila = filas.find((f) => Math.abs(f.y - y) <= TOLERANCIA_Y);
        if (!fila) {
            fila = { y, segmentos: [] };
            filas.push(fila);
        }
        fila.segmentos.push({ x, width, str: textoCrudo });
    }

    filas.sort((a, b) => b.y - a.y);

    const lineas = [];
    for (const fila of filas) {
        fila.segmentos.sort((a, b) => a.x - b.x);
        let linea = '';
        let prevEndX = null;

        for (const seg of fila.segmentos) {
            const textoSeg = seg.str;
            if (!linea) {
                linea = textoSeg;
            } else {
                const gap = prevEndX !== null ? seg.x - prevEndX : 10;
                const necesitaEspacio =
                    gap >= 1.5 && !linea.endsWith(' ') && !textoSeg.startsWith(' ');
                linea += (necesitaEspacio ? ' ' : '') + textoSeg;
            }
            prevEndX = seg.x + (Number.isFinite(seg.width) ? seg.width : 0);
        }

        const lineaLimpia = linea.replace(/[ \t]+/g, ' ').trim();
        if (lineaLimpia) {
            lineas.push(lineaLimpia);
        }
    }

    return lineas.join('\n');
};

/**
 * Evalúa si el texto extraído de un PDF contiene texto seleccionable real
 * o corresponde a un PDF escaneado / binario sin texto.
 */
export const evaluarTextoExtraidoPdf = (textoCrudo = '') => {
    const texto = String(textoCrudo || '').trim();
    if (texto.startsWith('%PDF-')) {
        return {
            valido: false,
            esEscaneado: false,
            texto: '',
            mensajeError:
                'No se pudo leer el texto del PDF. Probá subiéndolo de nuevo.',
        };
    }

    const caracteresUtiles = texto.replace(/[\s\r\n]+/g, '');
    if (caracteresUtiles.length < 6) {
        return {
            valido: false,
            esEscaneado: true,
            texto: '',
            mensajeError: MENSAJE_PDF_ESCANEADO,
        };
    }

    return {
        valido: true,
        esEscaneado: false,
        texto,
        mensajeError: null,
    };
};

/**
 * Lee un ArrayBuffer / Uint8Array de PDF página por página usando pdf.js local
 * y devuelve el texto extraído preservando renglones, o un aviso explícito si es un PDF escaneado.
 */
export const extraerTextoDePdfBuffer = async (
    bufferPdf,
    pdfjsLibRef = null,
    opciones = {}
) => {
    const pdfjs =
        pdfjsLibRef ||
        (typeof globalThis !== 'undefined' ? globalThis.pdfjsLib : null);

    if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
        throw new Error('La librería local pdf.js no está disponible para procesar archivos PDF.');
    }

    const datos =
        bufferPdf instanceof Uint8Array
            ? bufferPdf
            : bufferPdf instanceof ArrayBuffer
              ? new Uint8Array(bufferPdf)
              : new Uint8Array(bufferPdf?.buffer || bufferPdf);

    const disableWorker =
        opciones.disableWorker !== undefined
            ? opciones.disableWorker
            : typeof Worker === 'undefined';

    const tareaCarga = pdfjs.getDocument({
        data: datos,
        verbosity: 0,
        disableWorker,
        ...opciones,
        // Mitigación CVE-2024-4367: impedir ejecución de eval en fuentes PDF incluso si opciones lo habilita
        isEvalSupported: false,
    });

    const pdfDoc = await tareaCarga.promise;
    try {
        const paginasTexto = [];
        for (let numPagina = 1; numPagina <= pdfDoc.numPages; numPagina++) {
            const pagina = await pdfDoc.getPage(numPagina);
            const contenido = await pagina.getTextContent();
            const textoPagina = reconstruirLineasDeItemsPdf(contenido?.items || []);
            if (textoPagina) {
                paginasTexto.push(textoPagina);
            }
        }

        const textoUnido = paginasTexto.join('\n').trim();
        const evaluacion = evaluarTextoExtraidoPdf(textoUnido);
        return {
            ok: evaluacion.valido,
            esEscaneado: evaluacion.esEscaneado,
            mensajeError: evaluacion.mensajeError,
            texto: evaluacion.texto,
            paginas: pdfDoc.numPages,
            lineas: evaluacion.texto ? evaluacion.texto.split('\n').length : 0,
        };
    } finally {
        if (typeof pdfDoc?.destroy === 'function') {
            await pdfDoc.destroy().catch(() => {});
        }
    }
};

export const TAMANO_MAXIMO_ARCHIVO_IMPORTACION_BYTES = 5 * 1024 * 1024;
export const MENSAJE_ARCHIVO_DEMASIADO_GRANDE =
    'El archivo supera el límite máximo permitido de 5 MB.';
export const MENSAJE_DOC_ANTIGUO = 'Guardá el archivo como .docx y volvé a subirlo';
export const MIMES_IMAGEN_IMPORTACION_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp'];
export const EXTENSIONES_IMAGEN_IMPORTACION_PERMITIDAS = ['.jpg', '.jpeg', '.png', '.webp'];
export const LADO_MAXIMO_IMAGEN_IMPORTACION_PX = 1600;
export const CALIDAD_JPEG_IMAGEN_IMPORTACION = 0.85;
export const MENSAJE_TIPO_IMAGEN_INVALIDO = 'Elegí una foto JPG, PNG o WEBP.';
export const MENSAJE_FOTO_LISTA_IA = 'Foto lista para analizar con IA';

const EXTENSIONES_IMAGEN_CUALQUIERA = [
    ...EXTENSIONES_IMAGEN_IMPORTACION_PERMITIDAS,
    '.gif',
    '.bmp',
    '.svg',
    '.heic',
    '.heif',
    '.tiff',
    '.tif',
    '.avif',
    '.ico',
];
const EXTENSIONES_TEXTO_IMPORTACION = ['.csv', '.txt'];

/**
 * Determina si un archivo seleccionado corresponde a una imagen (permitida o no).
 */
export const esArchivoImagenImportacion = (archivo) => {
    if (!archivo) return false;
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    if (tipo.startsWith('image/')) return true;
    return EXTENSIONES_IMAGEN_CUALQUIERA.some((ext) => nombre.endsWith(ext));
};

/**
 * Valida que una imagen seleccionada para importación sea JPG, PNG o WEBP y no supere 5 MB.
 */
export const validarArchivoImagenImportacion = (
    archivo,
    maxBytes = TAMANO_MAXIMO_ARCHIVO_IMPORTACION_BYTES
) => {
    if (!archivo) {
        return { valido: false, mensajeError: 'No se seleccionó ninguna foto.' };
    }
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    const extPermitida = EXTENSIONES_IMAGEN_IMPORTACION_PERMITIDAS.some((ext) =>
        nombre.endsWith(ext)
    );
    const mimePermitido = MIMES_IMAGEN_IMPORTACION_PERMITIDOS.includes(tipo);

    if ((tipo && !mimePermitido) || (!tipo && !extPermitida)) {
        return { valido: false, mensajeError: MENSAJE_TIPO_IMAGEN_INVALIDO };
    }
    if (!mimePermitido && !extPermitida) {
        return { valido: false, mensajeError: MENSAJE_TIPO_IMAGEN_INVALIDO };
    }

    const tamano = Number(archivo.size ?? 0);
    if (Number.isFinite(tamano) && tamano <= 0 && archivo.size !== undefined) {
        return { valido: false, mensajeError: 'La foto está vacía. Elegí otra.' };
    }
    if (Number.isFinite(tamano) && tamano > maxBytes) {
        return { valido: false, mensajeError: MENSAJE_ARCHIVO_DEMASIADO_GRANDE };
    }
    return { valido: true, mensajeError: null };
};

/**
 * Valida tipo y tamaño de cualquier archivo elegido en la carga de listas de proveedores.
 */
export const validarArchivoImportacionGeneral = (
    archivo,
    maxBytes = TAMANO_MAXIMO_ARCHIVO_IMPORTACION_BYTES
) => {
    if (!archivo) {
        return { valido: false, mensajeError: 'No se seleccionó ningún archivo.' };
    }
    if (esArchivoDocAntiguo(archivo)) {
        return { valido: false, mensajeError: MENSAJE_DOC_ANTIGUO };
    }
    if (esArchivoImagenImportacion(archivo)) {
        return validarArchivoImagenImportacion(archivo, maxBytes);
    }

    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    const esTexto =
        EXTENSIONES_TEXTO_IMPORTACION.some((ext) => nombre.endsWith(ext)) ||
        tipo === 'text/csv' ||
        tipo === 'text/plain';
    const soportado =
        esArchivoPdf(archivo) || esArchivoExcel(archivo) || esArchivoDocx(archivo) || esTexto;

    if (!soportado) {
        return {
            valido: false,
            mensajeError:
                'Formato no compatible. Subí Excel, PDF, Word, foto (JPG, PNG, WEBP) o texto.',
        };
    }
    return validarTamanoArchivoImportacion(archivo, maxBytes);
};

/**
 * Calcula ancho y alto finales para reescalar una foto sin deformarla,
 * acotando su lado mayor a `ladoMaximo` píxeles.
 */
export const calcularDimensionesReescaladoImagen = (
    anchoOriginal,
    altoOriginal,
    ladoMaximo = LADO_MAXIMO_IMAGEN_IMPORTACION_PX
) => {
    const ancho = Number(anchoOriginal);
    const alto = Number(altoOriginal);
    const maxLado = Number(ladoMaximo);

    if (
        !Number.isFinite(ancho) ||
        !Number.isFinite(alto) ||
        !Number.isFinite(maxLado) ||
        ancho <= 0 ||
        alto <= 0 ||
        maxLado <= 0
    ) {
        throw new Error('Dimensiones de imagen inválidas.');
    }

    const mayorLado = Math.max(ancho, alto);
    if (mayorLado <= maxLado) {
        return {
            ancho: Math.round(ancho),
            alto: Math.round(alto),
            reescalada: false,
        };
    }

    const escala = maxLado / mayorLado;
    return {
        ancho: Math.max(1, Math.round(ancho * escala)),
        alto: Math.max(1, Math.round(alto * escala)),
        reescalada: true,
    };
};

// PDF escaneado: las páginas se dibujan una debajo de otra en una sola imagen para el modelo de visión.
export const MAX_PAGINAS_PDF_ESCANEADO = 3;
export const ALTO_MAXIMO_LIENZO_PDF_PX = 4800;
// Tope de ampliación: una página chica ampliada de más pesa sin ganar nitidez.
export const ESCALA_MAXIMA_PDF_ESCANEADO = 3;
export const MENSAJE_PDF_ESCANEADO_LISTO = 'PDF escaneado: se va a analizar como foto con la IA';

/**
 * Calcula cómo apilar las primeras páginas de un PDF escaneado en un único lienzo.
 * Recibe el tamaño de cada página a escala 1 (puntos de pdf.js) y, opcionalmente, el total de
 * páginas del documento (para avisar cuántas quedaron afuera). Devuelve la escala común,
 * el tamaño del lienzo y la posición vertical de cada página.
 */
export const calcularLienzoPdfEscaneado = (dimensionesPaginas = [], opciones = {}) => {
    const {
        ladoMaximo = LADO_MAXIMO_IMAGEN_IMPORTACION_PX,
        altoMaximo = ALTO_MAXIMO_LIENZO_PDF_PX,
        maxPaginas = MAX_PAGINAS_PDF_ESCANEADO,
        escalaMaxima = ESCALA_MAXIMA_PDF_ESCANEADO,
        totalPaginas = null,
    } = opciones;

    const validas = Array.isArray(dimensionesPaginas)
        ? dimensionesPaginas.filter(
              (p) =>
                  Number.isFinite(Number(p?.ancho)) &&
                  Number.isFinite(Number(p?.alto)) &&
                  Number(p.ancho) > 0 &&
                  Number(p.alto) > 0
          )
        : [];
    if (validas.length === 0) {
        throw new Error('El PDF no tiene páginas para dibujar.');
    }

    const usadas = validas.slice(0, Math.max(1, maxPaginas));
    const anchoMayor = Math.max(...usadas.map((p) => Number(p.ancho)));
    const altoTotal = usadas.reduce((suma, p) => suma + Number(p.alto), 0);
    const escala = Math.min(escalaMaxima, ladoMaximo / anchoMayor, altoMaximo / altoTotal);

    let y = 0;
    const paginas = usadas.map((p) => {
        const anchoPx = Math.max(1, Math.round(Number(p.ancho) * escala));
        const altoPx = Math.max(1, Math.round(Number(p.alto) * escala));
        const posicion = { y, ancho: anchoPx, alto: altoPx };
        y += altoPx;
        return posicion;
    });

    return {
        escala,
        ancho: Math.max(...paginas.map((p) => p.ancho)),
        alto: y,
        paginas,
        paginasUsadas: usadas.length,
        paginasOmitidas: Math.max(0, (Number(totalPaginas) || validas.length) - usadas.length),
    };
};

/**
 * Extrae el contenido base64 puro quitando el prefijo `data:<mime>;base64,`.
 */
export const extraerBase64DeDataUrl = (dataUrl = '') => {
    const texto = String(dataUrl || '').trim();
    const indice = texto.indexOf(';base64,');
    if (!texto.startsWith('data:') || indice === -1) {
        return '';
    }
    return texto.slice(indice + ';base64,'.length).trim();
};

/**
 * Valida antes de leer un archivo que no supere el tamaño máximo permitido (5 MB por defecto).
 */
export const validarTamanoArchivoImportacion = (
    archivo,
    maxBytes = TAMANO_MAXIMO_ARCHIVO_IMPORTACION_BYTES
) => {
    if (!archivo) {
        return { valido: false, mensajeError: 'No se seleccionó ningún archivo.' };
    }
    const tamano = Number(archivo.size ?? 0);
    if (Number.isFinite(tamano) && tamano > maxBytes) {
        return { valido: false, mensajeError: MENSAJE_ARCHIVO_DEMASIADO_GRANDE };
    }
    return { valido: true, mensajeError: null };
};

/**
 * Detecta archivos Word heredados en formato binario .doc (distinto de .docx).
 */
export const esArchivoDocAntiguo = (archivo) => {
    if (!archivo) return false;
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    if (nombre.endsWith('.docx')) return false;
    return nombre.endsWith('.doc') || tipo === 'application/msword';
};

/**
 * Determina si un archivo corresponde a una planilla Excel (.xlsx o .xls).
 */
export const esArchivoExcel = (archivo) => {
    if (!archivo) return false;
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    if (nombre.endsWith('.xlsx') || nombre.endsWith('.xls')) {
        return true;
    }
    // En Windows algunos navegadores reportan .csv como application/vnd.ms-excel
    if (
        nombre.endsWith('.csv') ||
        nombre.endsWith('.txt') ||
        nombre.endsWith('.pdf') ||
        nombre.endsWith('.doc') ||
        nombre.endsWith('.docx')
    ) {
        return false;
    }
    return (
        tipo === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        tipo === 'application/vnd.ms-excel'
    );
};

/**
 * Determina si un archivo corresponde a un documento Word moderno (.docx).
 */
export const esArchivoDocx = (archivo) => {
    if (!archivo) return false;
    const nombre = String(archivo.name || '').trim().toLowerCase();
    const tipo = String(archivo.type || '').trim().toLowerCase();
    return (
        nombre.endsWith('.docx') ||
        tipo === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
};

/**
 * Verifica si un texto CSV (por ejemplo, exportado desde la primera hoja de un Excel)
 * posee encabezados compatibles con la plantilla CSV directa del proyecto y filas válidas.
 */
export const evaluarCsvPlantillaDirecta = (contenidoCsv = '') => {
    const vacio = {
        compatible: false,
        resultado: parsearCsvProveedor(''),
    };
    const texto = String(contenidoCsv || '').trim();
    if (!texto) return vacio;

    const lineas = texto
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('#'));

    if (lineas.length < 2) return vacio;

    const primeraLinea = lineas[0];
    const delimitador = primeraLinea.includes(';')
        ? ';'
        : primeraLinea.includes(',')
          ? ','
          : primeraLinea.includes('\t')
            ? '\t'
            : null;

    if (!delimitador) return vacio;

    const colsCabecera = primeraLinea.split(delimitador).map((c) =>
        c
            .replace(/["']/g, '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
    );

    const tieneColumnaInsumo = colsCabecera.some(
        (c) => c.includes('insumo') || c.includes('producto') || c.includes('nombre')
    );
    const tieneColumnaPrecio = colsCabecera.some(
        (c) =>
            c.includes('precio') ||
            c.includes('total') ||
            c.includes('importe') ||
            c.includes('costo') ||
            c.includes('valor')
    );

    if (!tieneColumnaInsumo || !tieneColumnaPrecio) {
        return vacio;
    }

    const evalCsv = evaluarTextoComoCsvDirecto(texto);
    return {
        compatible: evalCsv.compatible,
        resultado: evalCsv.resultado,
    };
};

/**
 * Convierte la primera hoja de un archivo Excel (.xlsx / .xls) a texto CSV usando SheetJS local.
 */
export const extraerCsvDeExcelBuffer = (bufferExcel, xlsxRef = null) => {
    const xlsx =
        xlsxRef || (typeof globalThis !== 'undefined' ? globalThis.XLSX : null);

    if (
        !xlsx ||
        typeof xlsx.read !== 'function' ||
        typeof xlsx.utils?.sheet_to_csv !== 'function'
    ) {
        throw new Error(
            'La librería local SheetJS no está disponible para procesar archivos Excel.'
        );
    }

    if (!bufferExcel) {
        throw new Error('El archivo Excel está vacío o no se pudo leer.');
    }

    const datos =
        bufferExcel instanceof Uint8Array
            ? bufferExcel
            : bufferExcel instanceof ArrayBuffer
              ? new Uint8Array(bufferExcel)
              : new Uint8Array(bufferExcel?.buffer || bufferExcel);

    if (!datos || datos.byteLength === 0) {
        throw new Error('El archivo Excel está vacío o no contiene datos.');
    }

    const workbook = xlsx.read(datos, { type: 'array' });
    if (!workbook || !Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
        throw new Error('El archivo Excel no contiene hojas para importar.');
    }

    const nombreHoja = workbook.SheetNames[0];
    const primeraHoja = workbook.Sheets?.[nombreHoja];
    if (!primeraHoja) {
        throw new Error('La primera hoja del archivo Excel está vacía.');
    }

    const csv = String(
        xlsx.utils.sheet_to_csv(primeraHoja, { blankrows: false, rawNumbers: true }) || ''
    ).trim();

    if (!csv || csv.replace(/[,;\s\r\n]+/g, '').length === 0) {
        throw new Error('La primera hoja del archivo Excel está vacía o no contiene datos.');
    }

    const lineas = csv
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

    return {
        ok: true,
        csv,
        nombreHoja,
        totalHojas: workbook.SheetNames.length,
        lineas: lineas.length,
    };
};

/**
 * Extrae únicamente texto plano desde un archivo Word (.docx) usando Mammoth local.
 */
export const extraerTextoDeDocxBuffer = async (bufferDocx, mammothRef = null) => {
    const mammoth =
        mammothRef || (typeof globalThis !== 'undefined' ? globalThis.mammoth : null);

    if (!mammoth || typeof mammoth.extractRawText !== 'function') {
        throw new Error(
            'La librería local Mammoth no está disponible para procesar archivos Word (.docx).'
        );
    }

    if (!bufferDocx) {
        throw new Error('El archivo Word (.docx) está vacío o no se pudo leer.');
    }

    let arrayBuffer;
    if (bufferDocx instanceof ArrayBuffer) {
        arrayBuffer = bufferDocx;
    } else if (ArrayBuffer.isView(bufferDocx)) {
        arrayBuffer = bufferDocx.buffer.slice(
            bufferDocx.byteOffset,
            bufferDocx.byteOffset + bufferDocx.byteLength
        );
    } else if (bufferDocx?.buffer instanceof ArrayBuffer) {
        arrayBuffer = bufferDocx.buffer;
    } else {
        throw new Error('El formato del archivo Word (.docx) no es válido.');
    }

    if (arrayBuffer.byteLength === 0) {
        throw new Error('El archivo Word (.docx) está vacío o no contiene datos.');
    }

    const resultado = await mammoth.extractRawText({ arrayBuffer });
    const texto = String(resultado?.value || '').trim();
    if (!texto) {
        throw new Error(
            'El documento Word (.docx) no contiene texto legible para importar.'
        );
    }

    const lineas = texto
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

    return {
        ok: true,
        texto,
        lineas: lineas.length,
        advertencias: Array.isArray(resultado?.messages) ? resultado.messages : [],
    };
};

const UNIDADES_POR_BASE_RECETA = {
    g: [
        { valor: 'g', etiqueta: 'g (Gramos)' },
        { valor: 'kg', etiqueta: 'kg (Kilogramos)' },
        { valor: 'mg', etiqueta: 'mg (Miligramos)' },
    ],
    ml: [
        { valor: 'ml', etiqueta: 'ml (Mililitros)' },
        { valor: 'l', etiqueta: 'l (Litros)' },
        { valor: 'cc', etiqueta: 'cc (Centímetros cúbicos)' },
    ],
    un: [
        { valor: 'un', etiqueta: 'un (Unidades)' },
        { valor: 'docena', etiqueta: 'docena (12 un)' },
    ],
};

const FACTORES_CONVERSION_RECETA = {
    'g->g': 1,
    'kg->g': 1000,
    'kilo->g': 1000,
    'mg->g': 0.001,
    'ml->ml': 1,
    'cc->ml': 1,
    'l->ml': 1000,
    'lt->ml': 1000,
    'litro->ml': 1000,
    'un->un': 1,
    'u->un': 1,
    'unidad->un': 1,
    'docena->un': 12,
};

/**
 * Verifica si el usuario autenticado posee un permiso granular activo.
 */
export const usuarioTienePermiso = (usuario, clavePermiso) => {
    if (!usuario || !clavePermiso) {
        return false;
    }
    const permisos = usuario.permisos;
    if (Array.isArray(permisos)) {
        if (permisos.includes(clavePermiso)) {
            return true;
        }
        // Superusuario sin PerfilUsuario emite rol DUENIO con lista de permisos vacía en JWT
        if (String(usuario.rol || '').toUpperCase() === 'DUENIO' && permisos.length === 0) {
            return true;
        }
        return false;
    }
    if (permisos && typeof permisos === 'object') {
        return Boolean(permisos[clavePermiso]);
    }
    return String(usuario.rol || '').toUpperCase() === 'DUENIO';
};

export const PERMISOS_POR_SECCION = {
    pos: ['ventas.cobrar_ticket'],
    caja: [
        'caja.abrir_turno',
        'caja.cerrar_turno',
        'caja.ver_efectivo_esperado',
        'caja.gestionar_turnos_ajenos',
    ],
    compras: [
        'compras.ver',
        'compras.registrar',
        'ia.importar_listas',
        'insumos.ver',
    ],
    recetas: ['recetas.ver'],
    finanzas: ['reportes.ver_financieros', 'reportes.ver_operativos'],
    personal: ['personal.ver'],
};

/**
 * Indica qué acciones rápidas de caja puede ver el usuario según sus permisos.
 * "Abrir turno" además se oculta mientras ya hay un turno abierto.
 */
/**
 * Elige el turno que la pantalla de Caja trata como "activo" para el usuario logueado.
 * El dueño y el encargado reciben en la lista los turnos de todo el equipo; si se tomara
 * el primer turno ABIERTO de cualquiera, cobrarían o cerrarían caja sobre el turno de otro
 * cajero. Por eso solo se consideran turnos propios: primero el abierto y, si no hay,
 * el más reciente (la lista llega ordenada por apertura descendente). Sin turnos propios → null.
 */
export const seleccionarTurnoPropio = (turnos = [], usuarioId = null) => {
    const miId = Number(usuarioId || 0);
    if (!miId || !Array.isArray(turnos)) {
        return null;
    }
    const propios = turnos.filter((t) => t && Number(t.usuario) === miId);
    return propios.find((t) => t.estado === 'ABIERTO') || propios[0] || null;
};

export const accionesCajaVisiblesParaUsuario = (usuario, turnoActivo = null) => ({
    movimiento: usuarioTienePermiso(usuario, 'caja.registrar_movimiento'),
    abrirTurno: usuarioTienePermiso(usuario, 'caja.abrir_turno') && turnoActivo?.estado !== 'ABIERTO',
});

/**
 * Devuelve la lista de secciones visibles (en el orden del menú) para el usuario.
 */
export const seccionesVisiblesParaUsuario = (usuario) => {
    if (!usuario || typeof usuario !== 'object') {
        return [];
    }
    return Object.entries(PERMISOS_POR_SECCION)
        .filter(([, permisosRequeridos]) =>
            permisosRequeridos.some((clave) => usuarioTienePermiso(usuario, clave))
        )
        .map(([seccion]) => seccion);
};

/**
 * Devuelve las unidades compatibles con la unidad base de un insumo ('g', 'ml', 'un').
 */
export const obtenerUnidadesCompatiblesReceta = (unidadBase = '') => {
    const base = String(unidadBase || '').trim().toLowerCase();
    if (UNIDADES_POR_BASE_RECETA[base]) {
        return UNIDADES_POR_BASE_RECETA[base];
    }
    return [
        ...UNIDADES_POR_BASE_RECETA.g,
        ...UNIDADES_POR_BASE_RECETA.ml,
        ...UNIDADES_POR_BASE_RECETA.un,
    ];
};

/**
 * Factor multiplicador para convertir una cantidad de receta a la unidad base del insumo.
 */
export const calcularFactorConversionReceta = (unidadOrigen = '', unidadBase = '') => {
    const origen = String(unidadOrigen || '').trim().toLowerCase();
    const base = String(unidadBase || '').trim().toLowerCase();
    if (!origen || !base || origen === base) return 1;
    return FACTORES_CONVERSION_RECETA[`${origen}->${base}`] ?? 1;
};

/**
 * Mano de obra y descartables de un producto, con la misma fórmula del backend
 * (obtener_desglose_costeo_producto): mano de obra = minutos × costo por hora / 60.
 * Devuelve null si la API ocultó los costos (usuario sin recetas.ver_costos).
 */
export const calcularCostosExtraReceta = (producto) => {
    if (!producto || producto.costo_hora_mano_obra === null || producto.costo_hora_mano_obra === undefined) {
        return null;
    }
    const minutos = Math.max(Number(producto.minutos_mano_obra) || 0, 0);
    const costoHora = Number(producto.costo_hora_mano_obra) || 0;
    const descartables = Number(producto.descartables) || 0;
    const manoObra = minutos > 0 ? (minutos * costoHora) / 60 : 0;
    return { minutos, costoHora, manoObra, descartables };
};

/**
 * Crea un fetch que agrega el token vigente y, ante un 401, renueva la sesión una vez
 * y repite el pedido. Si varios pedidos vencen a la vez comparten una sola renovación
 * (el refresh rota y se invalida, así que dos renovaciones en paralelo fallarían).
 * - renovarSesion(): true si renovó, false si la sesión ya no se puede renovar.
 *   Si lanza (por ejemplo, sin red), no se cierra la sesión y se devuelve el 401 original.
 * - alVencerSesion(): se llama cuando no se pudo renovar.
 */
export const crearFetchConSesion = ({ fetchFn, obtenerToken, renovarSesion, alVencerSesion }) => {
    let renovacionEnCurso = null;

    const conToken = (opciones = {}) => {
        const headers = new Headers(opciones.headers || {});
        const token = obtenerToken();
        if (token) headers.set('Authorization', `Bearer ${token}`);
        return { ...opciones, headers };
    };

    const renovar = () => {
        if (!renovacionEnCurso) {
            renovacionEnCurso = Promise.resolve()
                .then(() => renovarSesion())
                .finally(() => {
                    renovacionEnCurso = null;
                });
        }
        return renovacionEnCurso;
    };

    const fetchConSesion = async (url, opciones = {}) => {
        const respuesta = await fetchFn(url, conToken(opciones));
        if (respuesta.status !== 401) return respuesta;

        let renovada;
        try {
            renovada = await renovar();
        } catch {
            return respuesta;
        }
        if (!renovada) {
            alVencerSesion();
            return respuesta;
        }
        return fetchFn(url, conToken(opciones));
    };

    fetchConSesion.renovar = renovar;
    return fetchConSesion;
};

/**
 * Traduce un código de estado HTTP y el mensaje de la API a un texto claro para el usuario.
 */
export const mensajeErrorParaUsuario = (status, mensajeApi = '') => {
    const codigo = Number(status);
    if (codigo === 403) {
        return 'No tenés permiso para hacer esto.';
    }
    if (codigo === 401) {
        return 'Tu sesión venció. Volvé a ingresar.';
    }
    if (codigo === 429) {
        return 'Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.';
    }
    const mensajeLimpio = typeof mensajeApi === 'string' ? mensajeApi.trim() : '';
    // Errores de negocio (4xx) traen su motivo en español; los del servidor (5xx/red) van genéricos.
    if (codigo >= 400 && codigo < 500 && mensajeLimpio) {
        return mensajeLimpio;
    }
    return 'No se pudo completar la operación. Probá de nuevo en unos minutos.';
};

export const MENSAJE_IMPORTACION_SIN_CONEXION =
    'No se pudo conectar con el servidor. Revisá tu conexión y probá de nuevo.';

/**
 * Motivo legible cuando el pedido de análisis con IA no llega a crearse.
 * Antes todo terminaba en "revisá la configuración" y ocultaba sesiones vencidas,
 * archivos pesados o límites de pedidos.
 */
export const mensajeFallaImportacionIA = (status, mensajeApi = '') => {
    const codigo = Number(status);
    if (codigo === 413) {
        return 'El archivo es demasiado pesado para analizar. Probá con una foto o un PDF más liviano.';
    }
    if (codigo >= 500 || !Number.isFinite(codigo) || codigo === 0) {
        return 'El servicio de IA no respondió. Probá de nuevo en unos minutos.';
    }
    return mensajeErrorParaUsuario(codigo, mensajeApi);
};

/**
 * Extrae el mensaje legible desde una respuesta de error estándar { mensaje, detalles }.
 */
export const extraerMensajeErrorApi = (
    data,
    fallback = 'No se pudo completar la operación.'
) => {
    if (!data || typeof data !== 'object') return fallback;
    let detalleMsg = '';
    if (Array.isArray(data.detalles) && data.detalles.length > 0) {
        detalleMsg = String(data.detalles[0]);
    } else if (data.detalles && typeof data.detalles === 'object') {
        if (typeof data.detalles.mensaje === 'string' && data.detalles.mensaje.trim()) {
            detalleMsg = data.detalles.mensaje;
        } else {
            const primerValor = Object.values(data.detalles)[0];
            if (Array.isArray(primerValor) && primerValor.length > 0) {
                detalleMsg = String(primerValor[0]);
            } else if (typeof primerValor === 'string') {
                detalleMsg = primerValor;
            }
        }
    } else if (typeof data.detalles === 'string' && data.detalles.trim()) {
        detalleMsg = data.detalles;
    }
    return detalleMsg || data.mensaje || data.detail || fallback;
};

/**
 * Conserva únicamente los campos públicos necesarios para operar el POS en caché local,
 * descartando costos, márgenes y recetas para no exponer información sensible en el navegador.
 */
export const prepararCatalogoParaCache = (productos = []) => {
    if (!Array.isArray(productos)) {
        return [];
    }

    const limpios = [];
    for (const prod of productos) {
        if (!prod || typeof prod !== 'object') continue;
        const idNum = Number(prod.id);
        if (!Number.isInteger(idNum) || idNum <= 0) continue;

        const precioCentavos = convertirMontoACentavos(
            prod.precio_venta ?? prod.precioVenta ?? '0.00'
        );

        limpios.push({
            id: idNum,
            nombre: String(prod.nombre ?? ''),
            codigo_barras:
                prod.codigo_barras !== undefined && prod.codigo_barras !== null
                    ? String(prod.codigo_barras)
                    : null,
            precio_venta: formatearCentavosADecimal(precioCentavos),
            estado_activo:
                prod.estado_activo !== undefined ? Boolean(prod.estado_activo) : true,
        });
    }
    return limpios;
};

/**
 * Valida antes de cobrar (online u offline) que exista una carta real cargada
 * y que todos los ítems del carrito coincidan por id y precio con esa carta.
 */
export const validarCarritoContraCatalogo = (carrito = [], catalogo = []) => {
    if (!Array.isArray(catalogo) || catalogo.length === 0) {
        return {
            valido: false,
            mensaje:
                'No hay carta disponible. Conectate a internet para cargar los productos antes de vender.',
        };
    }

    if (!Array.isArray(carrito) || carrito.length === 0) {
        return {
            valido: false,
            mensaje: 'El ticket de venta está vacío.',
        };
    }

    const mapaCatalogo = new Map();
    for (const prod of catalogo) {
        if (!prod || typeof prod !== 'object') continue;
        const idNum = Number(prod.id);
        if (Number.isInteger(idNum) && idNum > 0) {
            mapaCatalogo.set(idNum, prod);
        }
    }

    if (mapaCatalogo.size === 0) {
        return {
            valido: false,
            mensaje:
                'No hay carta disponible. Conectate a internet para cargar los productos antes de vender.',
        };
    }

    for (const item of carrito) {
        const prodId = Number(item?.productoId ?? item?.producto ?? item?.producto_id);
        if (!Number.isInteger(prodId) || prodId <= 0) {
            return {
                valido: false,
                mensaje:
                    'Uno de los productos del ticket no es válido. Vacialo y volvé a cargarlo.',
            };
        }

        const prodCatalogo = mapaCatalogo.get(prodId);
        if (!prodCatalogo) {
            const nombreMostrar = item?.nombre ? `"${String(item.nombre)}"` : `#${prodId}`;
            return {
                valido: false,
                mensaje: `El producto ${nombreMostrar} no existe en la carta actual. Quitalo del ticket antes de cobrar.`,
            };
        }

        const precioCatalogoCentavos = convertirMontoACentavos(
            prodCatalogo.precio_venta ?? prodCatalogo.precioVenta
        );
        const tieneCentavos =
            item?.precioUnitarioCentavos !== undefined &&
            item?.precioUnitarioCentavos !== null &&
            Number.isFinite(Number(item.precioUnitarioCentavos));
        const precioItemCentavos = tieneCentavos
            ? Math.round(Number(item.precioUnitarioCentavos))
            : convertirMontoACentavos(
                  item?.precioUnitarioDecimal ?? item?.precio_unitario ?? item?.precio_venta
              );

        if (precioItemCentavos !== precioCatalogoCentavos) {
            const nombreMostrar = prodCatalogo.nombre || item?.nombre || `#${prodId}`;
            return {
                valido: false,
                mensaje: `El precio de "${nombreMostrar}" cambió en la carta actual. Quitalo y volvé a agregarlo antes de cobrar.`,
            };
        }
    }

    return {
        valido: true,
        mensaje: '',
    };
};

// Debe coincidir con PERMISOS_CATALOGO y ROLES_PLANTILLAS en backend-django/apps/usuarios/constantes.py
export const GRUPOS_PERMISOS_EQUIPO = [
    {
        id: 'ventas',
        titulo: 'Ventas',
        permisos: [
            { clave: 'ventas.cobrar_ticket', etiqueta: 'Cobrar tickets' },
            { clave: 'ventas.anular_ticket', etiqueta: 'Anular tickets' },
            { clave: 'ventas.aplicar_descuento', etiqueta: 'Aplicar descuentos' },
            { clave: 'ventas.ver_historial_propio', etiqueta: 'Ver sus propias ventas' },
            { clave: 'ventas.ver_historial_todos', etiqueta: 'Ver las ventas de todo el equipo' },
        ],
    },
    {
        id: 'caja',
        titulo: 'Caja',
        permisos: [
            { clave: 'caja.abrir_turno', etiqueta: 'Abrir turno de caja' },
            { clave: 'caja.cerrar_turno', etiqueta: 'Cerrar turno de caja' },
            { clave: 'caja.ver_efectivo_esperado', etiqueta: 'Ver el efectivo esperado en caja' },
            { clave: 'caja.registrar_movimiento', etiqueta: 'Registrar entradas y salidas de caja' },
            { clave: 'caja.gestionar_turnos_ajenos', etiqueta: 'Administrar turnos de otros empleados' },
        ],
    },
    {
        id: 'insumos',
        titulo: 'Insumos',
        permisos: [
            { clave: 'insumos.ver', etiqueta: 'Ver insumos' },
            { clave: 'insumos.crear', etiqueta: 'Agregar insumos' },
            { clave: 'insumos.editar', etiqueta: 'Editar insumos' },
            { clave: 'insumos.eliminar', etiqueta: 'Borrar insumos' },
        ],
    },
    {
        id: 'compras',
        titulo: 'Compras',
        permisos: [
            { clave: 'compras.ver', etiqueta: 'Ver compras realizadas' },
            { clave: 'compras.registrar', etiqueta: 'Registrar compras' },
        ],
    },
    {
        id: 'recetas',
        titulo: 'Recetas y carta',
        permisos: [
            { clave: 'recetas.ver', etiqueta: 'Ver la carta y las recetas' },
            { clave: 'recetas.crear', etiqueta: 'Crear productos y recetas' },
            { clave: 'recetas.editar', etiqueta: 'Editar precios y recetas' },
            { clave: 'recetas.eliminar', etiqueta: 'Quitar ingredientes o recetas' },
            { clave: 'recetas.ver_costos', etiqueta: 'Ver costos de las recetas' },
        ],
    },
    {
        id: 'reportes',
        titulo: 'Reportes',
        permisos: [
            { clave: 'reportes.ver_financieros', etiqueta: 'Ver reportes de ganancias y dinero' },
            { clave: 'reportes.ver_operativos', etiqueta: 'Ver reportes de actividad del local' },
        ],
    },
    {
        id: 'ia',
        titulo: 'Asistente IA',
        permisos: [
            { clave: 'ia.importar_listas', etiqueta: 'Cargar listas de proveedores con IA' },
        ],
    },
    {
        id: 'personal',
        titulo: 'Equipo',
        permisos: [
            { clave: 'personal.ver', etiqueta: 'Ver la lista del equipo' },
            { clave: 'personal.crear', etiqueta: 'Agregar empleados' },
            { clave: 'personal.editar', etiqueta: 'Cambiar datos y rol de empleados' },
            { clave: 'personal.ajustar_permisos', etiqueta: 'Dar o quitar permisos' },
            { clave: 'personal.desactivar', etiqueta: 'Dar de baja y reactivar empleados' },
        ],
    },
    {
        id: 'auditoria',
        titulo: 'Registro de cambios',
        permisos: [
            { clave: 'auditoria.ver_logs', etiqueta: 'Ver el registro de cambios del equipo' },
        ],
    },
];

export const PERMISOS_CATALOGO_EQUIPO = GRUPOS_PERMISOS_EQUIPO.flatMap((grupo) =>
    grupo.permisos.map((item) => item.clave)
);

// Debe coincidir con ROLES_PLANTILLAS en backend-django/apps/usuarios/constantes.py
export const ROLES_PLANTILLAS = {
    DUENIO: Object.fromEntries(PERMISOS_CATALOGO_EQUIPO.map((clave) => [clave, true])),
    ENCARGADO: {
        'ventas.cobrar_ticket': true,
        'ventas.anular_ticket': true,
        'ventas.aplicar_descuento': true,
        'ventas.ver_historial_propio': true,
        'ventas.ver_historial_todos': true,
        'caja.abrir_turno': true,
        'caja.cerrar_turno': true,
        'caja.ver_efectivo_esperado': true,
        'caja.registrar_movimiento': true,
        'caja.gestionar_turnos_ajenos': true,
        'insumos.ver': true,
        'insumos.crear': true,
        'insumos.editar': true,
        'insumos.eliminar': false,
        'compras.ver': true,
        'compras.registrar': true,
        'recetas.ver': true,
        'recetas.crear': true,
        'recetas.editar': true,
        'recetas.eliminar': false,
        'recetas.ver_costos': true,
        'reportes.ver_financieros': false,
        'reportes.ver_operativos': true,
        'ia.importar_listas': false,
        'personal.ver': false,
        'personal.crear': false,
        'personal.editar': false,
        'personal.ajustar_permisos': false,
        'personal.desactivar': false,
        'auditoria.ver_logs': false,
    },
    CAJERO: {
        'ventas.cobrar_ticket': true,
        'ventas.anular_ticket': false,
        'ventas.aplicar_descuento': false,
        'ventas.ver_historial_propio': true,
        'ventas.ver_historial_todos': false,
        'caja.abrir_turno': true,
        'caja.cerrar_turno': true,
        'caja.ver_efectivo_esperado': false,
        'caja.registrar_movimiento': false,
        'caja.gestionar_turnos_ajenos': false,
        'insumos.ver': false,
        'insumos.crear': false,
        'insumos.editar': false,
        'insumos.eliminar': false,
        'compras.ver': false,
        'compras.registrar': false,
        'recetas.ver': false,
        'recetas.crear': false,
        'recetas.editar': false,
        'recetas.eliminar': false,
        'recetas.ver_costos': false,
        'reportes.ver_financieros': false,
        'reportes.ver_operativos': false,
        'ia.importar_listas': false,
        'personal.ver': false,
        'personal.crear': false,
        'personal.editar': false,
        'personal.ajustar_permisos': false,
        'personal.desactivar': false,
        'auditoria.ver_logs': false,
    },
};

/**
 * Devuelve una copia de la plantilla de permisos predeterminados para un rol dado.
 */
export const obtenerPlantillaRol = (rol = 'CAJERO') => {
    const claveRol = String(rol || 'CAJERO').trim().toUpperCase();
    const plantilla = ROLES_PLANTILLAS[claveRol] || ROLES_PLANTILLAS.CAJERO;
    return { ...plantilla };
};

/**
 * Construye el diccionario completo { clave: boolean } para todas las claves del catálogo
 * a partir de una lista/Set de claves marcadas o un objeto parcial de casillas.
 */
export const construirDictPermisosDesdeSeleccion = (seleccion = []) => {
    const activas = new Set();
    if (Array.isArray(seleccion) || seleccion instanceof Set) {
        for (const clave of seleccion) {
            if (typeof clave === 'string') activas.add(clave);
        }
    } else if (seleccion && typeof seleccion === 'object') {
        for (const [clave, valor] of Object.entries(seleccion)) {
            if (valor) activas.add(clave);
        }
    }
    const completo = {};
    for (const clave of PERMISOS_CATALOGO_EQUIPO) {
        completo[clave] = activas.has(clave);
    }
    return completo;
};

/**
 * Obtiene el diccionario completo de permisos iniciales de un empleado para premarcar casillas.
 */
export const obtenerPermisosInicialesEmpleado = (empleado) => {
    if (Array.isArray(empleado?.permisos_activos)) {
        return construirDictPermisosDesdeSeleccion(empleado.permisos_activos);
    }
    const base = obtenerPlantillaRol(empleado?.rol || 'CAJERO');
    if (
        empleado?.permisos &&
        typeof empleado.permisos === 'object' &&
        !Array.isArray(empleado.permisos)
    ) {
        for (const clave of PERMISOS_CATALOGO_EQUIPO) {
            if (clave in empleado.permisos) {
                base[clave] = Boolean(empleado.permisos[clave]);
            }
        }
    }
    return base;
};

/**
 * Indica qué botones globales de la pantalla Equipo & Permisos ve el usuario actual.
 */
export const accionesEquipoVisiblesParaUsuario = (usuarioActual) => ({
    agregarEmpleado: usuarioTienePermiso(usuarioActual, 'personal.crear'),
});

/**
 * Indica qué acciones ve el usuario actual sobre la tarjeta de un empleado.
 * Un usuario nunca puede darse de baja ni reactivarse a sí mismo.
 */
export const accionesEmpleadoVisiblesParaUsuario = (usuarioActual, empleado) => {
    if (!usuarioActual || !empleado) {
        return {
            permisos: false,
            cambiarRol: false,
            darDeBaja: false,
            reactivar: false,
        };
    }

    const idActual = usuarioActual.id ?? usuarioActual.user_id ?? null;
    const idEmpleado = empleado.id ?? null;
    const tieneAmbosIds =
        idActual !== null &&
        idActual !== undefined &&
        idEmpleado !== null &&
        idEmpleado !== undefined;
    const esMismoUsuario = tieneAmbosIds
        ? Number(idActual) === Number(idEmpleado)
        : Boolean(
              usuarioActual.username &&
                  empleado.username &&
                  usuarioActual.username === empleado.username
          );

    const puedeDesactivar = usuarioTienePermiso(usuarioActual, 'personal.desactivar');
    const estaActivo = empleado.is_active !== false;

    return {
        permisos: usuarioTienePermiso(usuarioActual, 'personal.ajustar_permisos'),
        cambiarRol: usuarioTienePermiso(usuarioActual, 'personal.editar'),
        darDeBaja: puedeDesactivar && estaActivo && !esMismoUsuario,
        reactivar: puedeDesactivar && !estaActivo && !esMismoUsuario,
    };
};

/**
 * Personas con un pedido "olvidé mi contraseña" pendiente que el usuario actual puede
 * atender (misma regla que el botón "Restablecer clave").
 */
export const pedidosClaveParaAtender = (usuarioActual, empleados = []) =>
    (Array.isArray(empleados) ? empleados : []).filter(
        (empleado) => Boolean(empleado?.pedido_clave_pendiente) && puedeRestablecerClaveDe(usuarioActual, empleado)
    );

export const LARGO_MINIMO_CLAVE = 8;

/**
 * Espeja services.puede_restablecer_clave de Django para mostrar u ocultar el botón.
 * El servidor vuelve a decidir: esto es solo para no ofrecer algo que va a fallar.
 * - superadmin: a cualquiera menos a sí mismo;
 * - dueño: solo a encargados y cajeros.
 * El rol del superadmin llega como DUENIO, por eso se mira is_superuser primero.
 */
export const puedeRestablecerClaveDe = (usuarioActual, empleado) => {
    if (!usuarioActual || !empleado) return false;
    const idActual = usuarioActual.id ?? usuarioActual.user_id ?? null;
    if (idActual === null || empleado.id === null || empleado.id === undefined) return false;
    if (Number(idActual) === Number(empleado.id)) return false;
    if (usuarioActual.is_superuser === true) return true;
    const rolActual = String(usuarioActual.rol || '').toUpperCase();
    if (rolActual !== 'DUENIO' || empleado.is_superuser === true) return false;
    const rolEmpleado = String(empleado.rol || '').toUpperCase();
    return rolEmpleado === 'ENCARGADO' || rolEmpleado === 'CAJERO';
};

/**
 * Chequeo rápido del formulario de contraseña antes de llamar a la API. Devuelve el
 * mensaje de error o '' si está bien. Las reglas completas (claves comunes, parecido
 * al usuario) las aplica Django.
 */
export const validarFormularioClave = ({ actual = '', nueva = '', repetida = '', pedirActual = false } = {}) => {
    if (pedirActual && !actual) return 'Escribí tu contraseña actual.';
    if (!nueva) return 'Escribí la contraseña nueva.';
    if (nueva.length < LARGO_MINIMO_CLAVE) {
        return `La contraseña nueva tiene que tener al menos ${LARGO_MINIMO_CLAVE} caracteres.`;
    }
    if (/^\d+$/.test(nueva)) return 'La contraseña nueva no puede ser solo números.';
    if (nueva !== repetida) return 'Las contraseñas nuevas no coinciden.';
    if (pedirActual && nueva === actual) return 'La contraseña nueva tiene que ser distinta de la actual.';
    return '';
};

export const CLAVE_SONIDOS_SILENCIADOS = 'sapori_sonidos_silenciados';

/**
 * Secuencias de notas puras para sintetizar avisos cortos con Web Audio API.
 * Cada nota incluye frecuencia en Hz (> 0) y duración en segundos (> 0).
 */
export const SONIDOS = {
    cobro: [
        { frecuencia: 523.25, duracion: 0.09, retardo: 0, tipo: 'triangle', ganancia: 0.09 },
        { frecuencia: 659.25, duracion: 0.14, retardo: 0.085, tipo: 'triangle', ganancia: 0.1 },
    ],
    escaneo: [{ frecuencia: 1046.5, duracion: 0.045, retardo: 0, tipo: 'sine', ganancia: 0.07 }],
    error: [{ frecuencia: 196.0, duracion: 0.16, retardo: 0, tipo: 'triangle', ganancia: 0.1 }],
    caja: [
        { frecuencia: 440.0, duracion: 0.08, retardo: 0, tipo: 'sine', ganancia: 0.08 },
        { frecuencia: 587.33, duracion: 0.13, retardo: 0.08, tipo: 'sine', ganancia: 0.09 },
    ],
    aviso: [
        { frecuencia: 783.99, duracion: 0.07, retardo: 0, tipo: 'sine', ganancia: 0.08 },
        { frecuencia: 880.0, duracion: 0.1, retardo: 0.1, tipo: 'sine', ganancia: 0.08 },
    ],
};

/**
 * Lee si el usuario silenció los sonidos; por defecto quedan activados (false).
 * Tolera entornos sin localStorage o errores de acceso.
 */
export const leerPreferenciaSonidosSilenciados = (storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    if (!storage || typeof storage.getItem !== 'function') return false;
    try {
        const valor = storage.getItem(CLAVE_SONIDOS_SILENCIADOS);
        return valor === 'true' || valor === '1';
    } catch {
        return false;
    }
};

/**
 * Guarda la preferencia de silencio en storage sin propagar errores de cuota o seguridad.
 */
export const guardarPreferenciaSonidosSilenciados = (silenciado, storagePersonalizado = null) => {
    const storage = obtenerStorageSeguro(storagePersonalizado);
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
        storage.setItem(CLAVE_SONIDOS_SILENCIADOS, silenciado ? 'true' : 'false');
        return true;
    } catch {
        return false;
    }
};

/**
 * Devuelve qué sonido de SONIDOS corresponde a un evento del sistema, o null si no debe sonar.
 */
export const obtenerSonidoParaEvento = (evento, contexto = {}) => {
    switch (evento) {
        case 'cobro':
        case 'venta.cobrada':
        case 'venta.offline':
        case 'importacion.confirmada':
            return 'cobro';
        case 'escaneo':
        case 'carrito.agregado':
            return 'escaneo';
        case 'caja':
        case 'turno.abierto':
        case 'turno.cerrado':
            return 'caja';
        case 'error':
            return 'error';
        case 'aviso':
            return 'aviso';
        case 'toast':
            return contexto?.tipo === 'peligro' ? 'error' : null;
        case 'socket': {
            const nombreEvento = contexto?.nombreEvento;
            if (nombreEvento === 'stock.bajo') return 'aviso';
            if (nombreEvento === 'costo.actualizado' && Boolean(contexto?.payload?.alertaMargenBajo)) {
                return 'aviso';
            }
            return null;
        }
        default:
            return null;
    }
};

/**
 * Determina si el usuario actual tiene permiso para ver/descargar/imprimir
 * el código QR de la carta pública (`recetas.editar`).
 */
export const puedeGestionarQrCarta = (usuario) => usuarioTienePermiso(usuario, 'recetas.editar');

/**
 * Construye la URL pública hacia `carta.html` respetando si la app
 * corre bajo el prefijo `/app/` (Express / Nginx) o en raíz `/`.
 */
export const construirUrlCartaPublica = (origin = '', pathname = '/') => {
    const origenLimpio = String(origin || '').trim().replace(/\/+$/, '');
    const ruta = String(pathname || '/').trim() || '/';

    let base = '';
    if (ruta === '/app' || ruta.startsWith('/app/')) {
        base = '/app';
    } else if (ruta.endsWith('/')) {
        base = ruta.slice(0, -1);
    } else {
        const ultimoSlash = ruta.lastIndexOf('/');
        base = ultimoSlash > 0 ? ruta.slice(0, ultimoSlash) : '';
    }

    const rutaFinal = `${base}/carta.html`;
    return origenLimpio ? `${origenLimpio}${rutaFinal}` : rutaFinal;
};

// ============================================================
// GENERADOR DE CÓDIGO QR ESTÁNDAR ISO/IEC 18004 (JS PURO)
// ============================================================
const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(() => {
    let valor = 1;
    for (let i = 0; i < 255; i++) {
        QR_GF_EXP[i] = valor;
        QR_GF_LOG[valor] = i;
        valor <<= 1;
        if (valor & 0x100) {
            valor ^= 0x11d;
        }
    }
    for (let i = 255; i < 512; i++) {
        QR_GF_EXP[i] = QR_GF_EXP[i - 255];
    }
})();

const qrGfMul = (a, b) => {
    if (a === 0 || b === 0) return 0;
    return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
};

const qrPolinomioGeneradorRs = (grado) => {
    let poly = [1];
    for (let i = 0; i < grado; i++) {
        const factor = [1, QR_GF_EXP[i]];
        const siguiente = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j++) {
            for (let k = 0; k < factor.length; k++) {
                siguiente[j + k] ^= qrGfMul(poly[j], factor[k]);
            }
        }
        poly = siguiente;
    }
    return poly;
};

const qrCalcularReedSolomon = (datos, numEc) => {
    const gen = qrPolinomioGeneradorRs(numEc);
    const resto = new Uint8Array(datos.length + numEc);
    resto.set(datos);
    for (let i = 0; i < datos.length; i++) {
        const coef = resto[i];
        if (coef !== 0) {
            for (let j = 0; j < gen.length; j++) {
                resto[i + j] ^= qrGfMul(gen[j], coef);
            }
        }
    }
    return Array.from(resto.slice(datos.length));
};

const QR_SPECS = {
    L: [
        null,
        { ver: 1, totalData: 19, ecPerBlock: 7, g1Blocks: 1, g1Data: 19, g2Blocks: 0, g2Data: 0, align: [] },
        { ver: 2, totalData: 34, ecPerBlock: 10, g1Blocks: 1, g1Data: 34, g2Blocks: 0, g2Data: 0, align: [6, 18] },
        { ver: 3, totalData: 55, ecPerBlock: 15, g1Blocks: 1, g1Data: 55, g2Blocks: 0, g2Data: 0, align: [6, 22] },
        { ver: 4, totalData: 80, ecPerBlock: 20, g1Blocks: 1, g1Data: 80, g2Blocks: 0, g2Data: 0, align: [6, 26] },
        { ver: 5, totalData: 108, ecPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0, align: [6, 30] },
        { ver: 6, totalData: 136, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 0, g2Data: 0, align: [6, 34] },
        { ver: 7, totalData: 156, ecPerBlock: 20, g1Blocks: 2, g1Data: 78, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
        { ver: 8, totalData: 194, ecPerBlock: 24, g1Blocks: 2, g1Data: 97, g2Blocks: 0, g2Data: 0, align: [6, 24, 42] },
        { ver: 9, totalData: 232, ecPerBlock: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0, align: [6, 26, 46] },
        { ver: 10, totalData: 274, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 2, g2Data: 69, align: [6, 28, 50] },
    ],
    M: [
        null,
        { ver: 1, totalData: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
        { ver: 2, totalData: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
        { ver: 3, totalData: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
        { ver: 4, totalData: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
        { ver: 5, totalData: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
        { ver: 6, totalData: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
        { ver: 7, totalData: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
        { ver: 8, totalData: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
        { ver: 9, totalData: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 26, 46] },
        { ver: 10, totalData: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: [6, 28, 50] },
    ],
};

const QR_ECC_FORMAT_BITS = { L: 1, M: 0 };

const qrCodificarBytesUtf8 = (texto) => {
    if (typeof TextEncoder !== 'undefined') {
        return Array.from(new TextEncoder().encode(texto));
    }
    const utf8 = unescape(encodeURIComponent(texto));
    return Array.from(utf8, (c) => c.charCodeAt(0));
};

const qrCalcularInfoFormato = (nivelEcc, mascara) => {
    const data5 = (QR_ECC_FORMAT_BITS[nivelEcc] << 3) | (mascara & 7);
    let rem = data5 << 10;
    for (let i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) {
            rem ^= 0x537 << (i - 10);
        }
    }
    return ((data5 << 10) | rem) ^ 0x5412;
};

const qrCalcularInfoVersion = (version) => {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
        if ((rem >> i) & 1) {
            rem ^= 0x1f25 << (i - 12);
        }
    }
    return (version << 12) | rem;
};

const qrAplicarMascaraCondicion = (mascara, r, c) => {
    switch (mascara) {
        case 0:
            return (r + c) % 2 === 0;
        case 1:
            return r % 2 === 0;
        case 2:
            return c % 3 === 0;
        case 3:
            return (r + c) % 3 === 0;
        case 4:
            return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5:
            return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6:
            return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7:
            return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default:
            return false;
    }
};

const qrEvaluarPenalidad = (matriz) => {
    const n = matriz.length;
    let penalidad = 0;

    // N1: corridas consecutivas >= 5 en filas y columnas
    for (let i = 0; i < n; i++) {
        let runFila = 1;
        let runCol = 1;
        for (let j = 1; j < n; j++) {
            if (matriz[i][j] === matriz[i][j - 1]) {
                runFila++;
            } else {
                if (runFila >= 5) penalidad += 3 + (runFila - 5);
                runFila = 1;
            }
            if (matriz[j][i] === matriz[j - 1][i]) {
                runCol++;
            } else {
                if (runCol >= 5) penalidad += 3 + (runCol - 5);
                runCol = 1;
            }
        }
        if (runFila >= 5) penalidad += 3 + (runFila - 5);
        if (runCol >= 5) penalidad += 3 + (runCol - 5);
    }

    // N2: bloques 2x2 del mismo color
    for (let r = 0; r < n - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
            const v = matriz[r][c];
            if (v === matriz[r][c + 1] && v === matriz[r + 1][c] && v === matriz[r + 1][c + 1]) {
                penalidad += 3;
            }
        }
    }

    // N3: patrón 1011101 precedido o seguido de 0000
    const esPatronN3 = (linea, idx) => {
        const p1 =
            idx + 10 < n &&
            linea[idx] &&
            !linea[idx + 1] &&
            linea[idx + 2] &&
            linea[idx + 3] &&
            linea[idx + 4] &&
            !linea[idx + 5] &&
            linea[idx + 6] &&
            !linea[idx + 7] &&
            !linea[idx + 8] &&
            !linea[idx + 9] &&
            !linea[idx + 10];
        const p2 =
            idx + 10 < n &&
            !linea[idx] &&
            !linea[idx + 1] &&
            !linea[idx + 2] &&
            !linea[idx + 3] &&
            linea[idx + 4] &&
            !linea[idx + 5] &&
            linea[idx + 6] &&
            linea[idx + 7] &&
            linea[idx + 8] &&
            !linea[idx + 9] &&
            linea[idx + 10];
        return (p1 ? 40 : 0) + (p2 ? 40 : 0);
    };
    for (let i = 0; i < n; i++) {
        const fila = matriz[i];
        const col = matriz.map((f) => f[i]);
        for (let j = 0; j <= n - 11; j++) {
            penalidad += esPatronN3(fila, j);
            penalidad += esPatronN3(col, j);
        }
    }

    // N4: proporción de módulos oscuros respecto al 50%
    let oscuros = 0;
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (matriz[r][c]) oscuros++;
        }
    }
    const pct = (oscuros * 100) / (n * n);
    penalidad += Math.floor(Math.abs(pct - 50) / 5) * 10;

    return penalidad;
};

const qrColocarFormato = (matriz, nivelEcc, mascara) => {
    const n = matriz.length;
    const bits = qrCalcularInfoFormato(nivelEcc, mascara);
    for (let i = 0; i < 15; i++) {
        const mod = Boolean((bits >> i) & 1);
        if (i < 6) {
            matriz[i][8] = mod;
        } else if (i < 8) {
            matriz[i + 1][8] = mod;
        } else {
            matriz[n - 15 + i][8] = mod;
        }

        if (i < 8) {
            matriz[8][n - i - 1] = mod;
        } else if (i < 9) {
            matriz[8][15 - i] = mod;
        } else {
            matriz[8][15 - i - 1] = mod;
        }
    }
    matriz[n - 8][8] = true;
};

/**
 * Genera la matriz booleana (true = módulo oscuro) de un código QR estándar ISO/IEC 18004
 * en modo Byte (UTF-8), versiones 1 a 10 y nivel de corrección 'L' o 'M'.
 */
export const generarMatrizQr = (texto, opciones = {}) => {
    const contenido = String(texto ?? '');
    if (!contenido) {
        throw new Error('El contenido para generar el código QR no puede estar vacío.');
    }

    const nivelEcc = String(opciones.nivelEcc || 'M').toUpperCase() === 'L' ? 'L' : 'M';
    const bytes = qrCodificarBytesUtf8(contenido);
    const tabla = QR_SPECS[nivelEcc];

    let spec = null;
    for (let v = 1; v <= 10; v++) {
        const candidato = tabla[v];
        const bitsConteo = v <= 9 ? 8 : 16;
        const bitsNecesarios = 4 + bitsConteo + bytes.length * 8;
        if (bitsNecesarios <= candidato.totalData * 8) {
            spec = candidato;
            break;
        }
    }
    if (!spec) {
        throw new Error('El texto excede la capacidad máxima soportada para el código QR.');
    }

    // 1. Armar flujo de bits en modo Byte (0100) + longitud + bytes + terminador + padding
    const bits = [];
    const agregarBits = (valor, cantidad) => {
        for (let i = cantidad - 1; i >= 0; i--) {
            bits.push((valor >> i) & 1);
        }
    };

    agregarBits(0b0100, 4);
    agregarBits(bytes.length, spec.ver <= 9 ? 8 : 16);
    for (const b of bytes) {
        agregarBits(b, 8);
    }

    const capacidadBits = spec.totalData * 8;
    const terminador = Math.min(4, capacidadBits - bits.length);
    for (let i = 0; i < terminador; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let j = 0; j < 8; j++) {
            byte = (byte << 1) | bits[i + j];
        }
        dataCodewords.push(byte);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < spec.totalData) {
        dataCodewords.push(padBytes[padIdx % 2]);
        padIdx++;
    }

    // 2. Bloques Reed-Solomon e intercalado ISO/IEC 18004
    const bloques = [];
    let offset = 0;
    for (let b = 0; b < spec.g1Blocks; b++) {
        const datos = dataCodewords.slice(offset, offset + spec.g1Data);
        offset += spec.g1Data;
        bloques.push({ datos, ec: qrCalcularReedSolomon(datos, spec.ecPerBlock) });
    }
    for (let b = 0; b < spec.g2Blocks; b++) {
        const datos = dataCodewords.slice(offset, offset + spec.g2Data);
        offset += spec.g2Data;
        bloques.push({ datos, ec: qrCalcularReedSolomon(datos, spec.ecPerBlock) });
    }

    const codewordsFinales = [];
    const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
    for (let i = 0; i < maxDataLen; i++) {
        for (const bloque of bloques) {
            if (i < bloque.datos.length) codewordsFinales.push(bloque.datos[i]);
        }
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
        for (const bloque of bloques) {
            codewordsFinales.push(bloque.ec[i]);
        }
    }

    const bitsFinales = [];
    for (const cw of codewordsFinales) {
        for (let i = 7; i >= 0; i--) {
            bitsFinales.push((cw >> i) & 1);
        }
    }

    // 3. Construir matriz base con patrones de función
    const size = spec.ver * 4 + 17;
    const base = Array.from({ length: size }, () => Array(size).fill(false));
    const esFuncion = Array.from({ length: size }, () => Array(size).fill(false));

    const colocarFinder = (topR, leftC) => {
        for (let r = -1; r <= 7; r++) {
            for (let c = -1; c <= 7; c++) {
                const rr = topR + r;
                const cc = leftC + c;
                if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
                const enBorde = r === 0 || r === 6 || c === 0 || c === 6;
                const enCentro = r >= 2 && r <= 4 && c >= 2 && c <= 4;
                const dentro = r >= 0 && r <= 6 && c >= 0 && c <= 6;
                base[rr][cc] = dentro && (enBorde || enCentro);
                esFuncion[rr][cc] = true;
            }
        }
    };

    colocarFinder(0, 0);
    colocarFinder(0, size - 7);
    colocarFinder(size - 7, 0);

    // Patrones de alineación (versiones >= 2)
    for (const cr of spec.align) {
        for (const cc of spec.align) {
            if (
                (cr <= 8 && cc <= 8) ||
                (cr <= 8 && cc >= size - 9) ||
                (cr >= size - 9 && cc <= 8)
            ) {
                continue;
            }
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const rr = cr + dr;
                    const cc2 = cc + dc;
                    const oscuro =
                        Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
                    base[rr][cc2] = oscuro;
                    esFuncion[rr][cc2] = true;
                }
            }
        }
    }

    // Patrones de sincronización (timing)
    for (let i = 8; i < size - 8; i++) {
        const mod = i % 2 === 0;
        base[6][i] = mod;
        esFuncion[6][i] = true;
        base[i][6] = mod;
        esFuncion[i][6] = true;
    }

    // Reservar zona de información de formato y módulo oscuro fijo
    for (let i = 0; i < 9; i++) {
        if (i !== 6) {
            esFuncion[8][i] = true;
            esFuncion[i][8] = true;
        }
    }
    for (let i = 0; i < 8; i++) {
        esFuncion[8][size - 1 - i] = true;
        esFuncion[size - 1 - i][8] = true;
    }
    base[size - 8][8] = true;
    esFuncion[size - 8][8] = true;

    // Información de versión (versiones >= 7)
    if (spec.ver >= 7) {
        const bitsVer = qrCalcularInfoVersion(spec.ver);
        for (let i = 0; i < 18; i++) {
            const mod = Boolean((bitsVer >> i) & 1);
            const r = Math.floor(i / 3);
            const c = size - 11 + (i % 3);
            base[r][c] = mod;
            esFuncion[r][c] = true;
            base[c][r] = mod;
            esFuncion[c][r] = true;
        }
    }

    // 4. Colocar bits en zigzag de abajo hacia arriba / arriba hacia abajo
    let bitIdx = 0;
    let haciaArriba = true;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
            const fila = haciaArriba ? size - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (!esFuncion[fila][c]) {
                    const bit = bitIdx < bitsFinales.length ? bitsFinales[bitIdx] : 0;
                    base[fila][c] = Boolean(bit);
                    bitIdx++;
                }
            }
        }
        haciaArriba = !haciaArriba;
    }

    // 5. Seleccionar la máscara óptima (0..7) minimizando penalidad ISO
    let mejorMatriz = null;
    let mejorPenalidad = Infinity;

    for (let mascara = 0; mascara < 8; mascara++) {
        const candidata = base.map((fila, r) =>
            fila.map((val, c) =>
                esFuncion[r][c] ? val : qrAplicarMascaraCondicion(mascara, r, c) ? !val : val
            )
        );
        qrColocarFormato(candidata, nivelEcc, mascara);
        const penalidad = qrEvaluarPenalidad(candidata);
        if (penalidad < mejorPenalidad) {
            mejorPenalidad = penalidad;
            mejorMatriz = candidata;
        }
    }

    return mejorMatriz;
};

/**
 * Genera un SVG vectorial nítido y escaneable con quiet zone ISO de 4 módulos
 * para la URL pública de la carta digital.
 */
export const generarSvgQrCarta = (url, opciones = {}) => {
    const matriz = generarMatrizQr(url, opciones);
    const n = matriz.length;
    const quietZone = Math.max(4, Number(opciones.quietZone ?? 4) || 4);
    const totalModulos = n + quietZone * 2;
    const tamanoPx = Number(opciones.tamanoPx ?? 260) || 260;
    const colorFondo = String(opciones.colorFondo || '#FFFFFF');
    const colorModulo = String(opciones.colorModulo || '#1A120E');

    const segmentosPath = [];
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (matriz[r][c]) {
                segmentosPath.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
            }
        }
    }

    const urlEscapada = escaparHtml(url);
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModulos} ${totalModulos}" ` +
        `width="${tamanoPx}" height="${tamanoPx}" role="img" ` +
        `aria-label="Código QR para abrir la carta digital: ${urlEscapada}" ` +
        `shape-rendering="crispEdges">` +
        `<rect width="100%" height="100%" fill="${escaparHtml(colorFondo)}" />` +
        `<path d="${segmentosPath.join('')}" fill="${escaparHtml(colorModulo)}" />` +
        `</svg>`
    );
};

// ============================================================
// MAPA DE UBICACIÓN EN LA CARTA PÚBLICA (OpenStreetMap)
// ============================================================
const parsearCoordenadaMapa = (valor, minimo, maximo) => {
    if (
        valor === null ||
        valor === undefined ||
        typeof valor === 'boolean' ||
        typeof valor === 'object'
    ) {
        return null;
    }
    if (typeof valor === 'string' && valor.trim() === '') {
        return null;
    }
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < minimo || numero > maximo) {
        return null;
    }
    return numero;
};

/**
 * Construye las URLs de OpenStreetMap (iframe embebido con bbox/marker y enlace externo)
 * a partir de las coordenadas configuradas. Si faltan o son inválidas, devuelve null.
 */
export const construirUrlsMapaOpenStreetMap = (ubicacion, opciones = {}) => {
    if (!ubicacion || typeof ubicacion !== 'object') {
        return null;
    }
    const opts = opciones && typeof opciones === 'object' ? opciones : {};

    const latitud = parsearCoordenadaMapa(ubicacion.latitud ?? ubicacion.lat, -90, 90);
    const longitud = parsearCoordenadaMapa(
        ubicacion.longitud ?? ubicacion.lon ?? ubicacion.lng,
        -180,
        180
    );

    if (latitud === null || longitud === null) {
        return null;
    }

    const deltaBruto = Number(opts.delta ?? 0.004);
    const delta =
        Number.isFinite(deltaBruto) && deltaBruto > 0 && deltaBruto <= 1 ? deltaBruto : 0.004;

    const minLat = Math.max(-90, latitud - delta).toFixed(6);
    const maxLat = Math.min(90, latitud + delta).toFixed(6);
    const minLon = Math.max(-180, longitud - delta).toFixed(6);
    const maxLon = Math.min(180, longitud + delta).toFixed(6);
    const latStr = latitud.toFixed(6);
    const lonStr = longitud.toFixed(6);

    const zoomBruto = Number(opts.zoom ?? 17);
    const zoom = Number.isInteger(zoomBruto) && zoomBruto >= 1 && zoomBruto <= 19 ? zoomBruto : 17;

    const direccion =
        typeof ubicacion.direccion === 'string' ? ubicacion.direccion.trim() : '';

    return {
        urlEmbed: `https://www.openstreetmap.org/export/embed.html?bbox=${minLon},${minLat},${maxLon},${maxLat}&layer=mapnik&marker=${latStr},${lonStr}`,
        urlMapa: `https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lonStr}#map=${zoom}/${latStr}/${lonStr}`,
        direccion,
        latitud,
        longitud,
    };
};

/**
 * Resuelve la configuración de ubicación del local desde la configuración global de la web.
 * Devuelve null si no hay coordenadas configuradas.
 */
export const resolverUbicacionCartaPublica = (configGlobal) => {
    if (!configGlobal || typeof configGlobal !== 'object') {
        return null;
    }
    const ubicacion = configGlobal.ubicacionLocal ?? configGlobal.ubicacion ?? null;
    const mapa = construirUrlsMapaOpenStreetMap(ubicacion);
    if (!mapa) {
        return null;
    }
    return {
        visible: true,
        ...mapa,
    };
};

/**
 * Muestra u oculta la sección "Dónde estamos" en la carta pública según la configuración.
 * Si no hay coordenadas válidas, mantiene la sección oculta y no asigna src al iframe.
 */
export const renderizarUbicacionCarta = (elementos = {}, configGlobal = null) => {
    const { seccion, direccionEl, iframe, enlace } = elementos || {};
    const ubicacion = resolverUbicacionCartaPublica(configGlobal);

    if (!ubicacion) {
        if (seccion) {
            seccion.hidden = true;
        }
        if (iframe) {
            if (typeof iframe.removeAttribute === 'function') {
                iframe.removeAttribute('src');
            } else {
                iframe.src = '';
            }
        }
        if (enlace) {
            if (typeof enlace.removeAttribute === 'function') {
                enlace.removeAttribute('href');
            } else {
                enlace.href = '';
            }
        }
        if (direccionEl) {
            direccionEl.textContent = '';
            direccionEl.hidden = true;
        }
        return false;
    }

    if (direccionEl) {
        direccionEl.textContent = ubicacion.direccion;
        direccionEl.hidden = !ubicacion.direccion;
    }
    if (iframe) {
        iframe.src = ubicacion.urlEmbed;
    }
    if (enlace) {
        enlace.href = ubicacion.urlMapa;
    }
    if (seccion) {
        seccion.hidden = false;
    }
    return true;
};

// ============================================================
// ACCESO RÁPIDO EN MODO DEMOSTRACIÓN
// ============================================================
const PERFILES_DEMO_POR_BOTON = {
    'btn-demo-duenio': 'duenio',
    'btn-demo-encargado': 'encargado',
    'btn-demo-cajero': 'cajero',
    duenio_demo: 'duenio',
    encargado_demo: 'encargado',
    cajero_demo: 'cajero',
};

/**
 * Mapea un botón de demostración (por id, usuario o perfil) al perfil
 * aceptado por POST /api/auth/demo/. Devuelve null si no corresponde a ninguno.
 */
export const resolverPerfilDemoDesdeBoton = ({ id = '', usuario = '', perfil = '' } = {}) => {
    const perfilLimpio = String(perfil || '')
        .trim()
        .toLowerCase();
    if (
        perfilLimpio === 'duenio' ||
        perfilLimpio === 'encargado' ||
        perfilLimpio === 'cajero'
    ) {
        return perfilLimpio;
    }
    const porId = PERFILES_DEMO_POR_BOTON[String(id || '').trim()];
    if (porId) return porId;
    const porUsuario = PERFILES_DEMO_POR_BOTON[String(usuario || '').trim()];
    return porUsuario || null;
};

/**
 * Consulta GET /api/auth/demo/ para verificar si el acceso rápido de demostración
 * está habilitado en el servidor. Ante error o respuesta inválida, devuelve false.
 */
export const consultarDisponibilidadDemoApi = async ({ fetchFn, djangoUrl }) => {
    if (typeof fetchFn !== 'function' || !djangoUrl) {
        return false;
    }
    try {
        const base = String(djangoUrl).replace(/\/$/, '');
        const res = await fetchFn(`${base}/api/auth/demo/`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
        });
        if (!res || !res.ok) {
            return false;
        }
        const data = await res.json();
        return Boolean(data && data.disponible === true);
    } catch {
        return false;
    }
};

// ============================================================
// CONFIGURACIÓN FISCAL DEL LOCAL (HU14)
// ============================================================
export const ETIQUETAS_CONDICION_FISCAL = {
    NO_DECLARADA: 'Sin declarar',
    RESPONSABLE_INSCRIPTO: 'Responsable Inscripto',
    MONOTRIBUTISTA: 'Monotributista',
    EXENTO: 'IVA Exento',
};

/**
 * Solo el Dueño (o superusuario) puede ver y modificar la pantalla de configuración del local.
 */
export const puedeConfigurarLocal = (usuario) => {
    if (!usuario || typeof usuario !== 'object') {
        return false;
    }
    return Boolean(usuario.is_superuser) || String(usuario.rol || '').toUpperCase() === 'DUENIO';
};

/**
 * Devuelve la etiqueta legible en español de una condición fiscal.
 */
export const formatearEtiquetaCondicionFiscal = (codigo = 'NO_DECLARADA') => {
    const clave = String(codigo || 'NO_DECLARADA')
        .trim()
        .toUpperCase();
    return ETIQUETAS_CONDICION_FISCAL[clave] || 'Sin declarar';
};

/**
 * Evalúa si corresponde mostrar el aviso por falta de declaración fiscal y si el
 * usuario actual puede ir a declararla.
 */
export const evaluarAvisoCondicionFiscal = (configFiscal, usuario = null) => {
    if (!configFiscal || typeof configFiscal !== 'object') {
        return { mostrarAviso: false, puedeDeclarar: false, mensaje: '' };
    }
    const declarada =
        configFiscal.declarada !== undefined
            ? Boolean(configFiscal.declarada)
            : String(configFiscal.condicion_fiscal || 'NO_DECLARADA').toUpperCase() !==
              'NO_DECLARADA';

    if (declarada) {
        return { mostrarAviso: false, puedeDeclarar: false, mensaje: '' };
    }

    const puedeDeclarar = puedeConfigurarLocal(usuario);
    const mensajeDefecto = puedeDeclarar
        ? 'Todavía no declaraste la condición fiscal del local. Por ahora los costos se calculan incluyendo IVA (lo que realmente pagás).'
        : 'El dueño todavía no declaró la condición fiscal del local. Por ahora los costos se calculan incluyendo IVA (lo que realmente se paga).';

    return {
        mostrarAviso: true,
        puedeDeclarar,
        mensaje:
            puedeDeclarar && configFiscal.aviso
                ? String(configFiscal.aviso)
                : mensajeDefecto,
    };
};

// ============================================================
// PRECIO SUGERIDO CON MARGEN OBJETIVO Y COMPETENCIA (HU9)
// ============================================================
export const MULTIPLOS_REDONDEO_SUGERIDO = [50, 100];

/**
 * Redondea un monto en pesos al múltiplo configurado ($50 o $100) operando en centavos enteros.
 */
export const redondearAMultiplo = (monto, multiplo = 50) => {
    const multiploNum = Number(multiplo);
    if (!MULTIPLOS_REDONDEO_SUGERIDO.includes(multiploNum)) {
        throw new Error('El múltiplo de redondeo debe ser $50 o $100.');
    }

    const montoCentavos = convertirMontoACentavos(monto);
    if (montoCentavos < 0) {
        throw new Error('El monto a redondear no puede ser negativo.');
    }

    const multiploCentavos = multiploNum * 100;
    const unidades = Math.round(montoCentavos / multiploCentavos);
    return formatearCentavosADecimal(unidades * multiploCentavos);
};

/**
 * Calcula el precio sugerido en cliente para previsualización en vivo (HU9):
 * 1. Base = redondeo(costo / (1 - margen_objetivo), múltiplo $50 o $100).
 * 2. Si hay precios de competencia, acota el resultado a [mínimo, promedio].
 * Nunca modifica el precio de venta vigente.
 */
export const calcularPrecioSugeridoLocal = ({
    costoTotal = '0',
    margenObjetivo = '0.30',
    redondeoMultiplo = 50,
    preciosCompetencia = [],
} = {}) => {
    const costoNum = Number(String(costoTotal ?? 0).replace(',', '.'));
    if (!Number.isFinite(costoNum) || costoNum < 0) {
        throw new Error('El costo del producto no es válido.');
    }

    const margenNum = Number(String(margenObjetivo ?? 0.3).replace(',', '.'));
    if (!Number.isFinite(margenNum) || margenNum < 0 || margenNum >= 1) {
        throw new Error('El margen objetivo debe ser mayor o igual a 0% y menor al 100%.');
    }

    const multiploNum = Number(redondeoMultiplo ?? 50);
    if (!MULTIPLOS_REDONDEO_SUGERIDO.includes(multiploNum)) {
        throw new Error('El múltiplo de redondeo debe ser $50 o $100.');
    }

    const precioTeorico = costoNum > 0 ? costoNum / (1 - margenNum) : 0;
    const precioBaseRedondeado = redondearAMultiplo(precioTeorico.toFixed(2), multiploNum);
    const baseCentavos = convertirMontoACentavos(precioBaseRedondeado);

    const compCentavos = (Array.isArray(preciosCompetencia) ? preciosCompetencia : [])
        .map((item) => {
            const bruto = typeof item === 'object' && item !== null ? item.precio : item;
            return convertirMontoACentavos(bruto);
        })
        .filter((c) => c > 0);

    let competenciaMinimo = null;
    let competenciaPromedio = null;
    let precioSugeridoCentavos = baseCentavos;
    let acotadoPor = 'NINGUNO';

    if (compCentavos.length > 0) {
        const minC = Math.min(...compCentavos);
        const promC = Math.round(compCentavos.reduce((acc, c) => acc + c, 0) / compCentavos.length);
        competenciaMinimo = formatearCentavosADecimal(minC);
        competenciaPromedio = formatearCentavosADecimal(promC);

        if (baseCentavos > promC) {
            precioSugeridoCentavos = promC;
            acotadoPor = 'PROMEDIO';
        } else if (baseCentavos < minC) {
            precioSugeridoCentavos = minC;
            acotadoPor = 'MINIMO';
        }
    }

    const costoCentavos = convertirMontoACentavos(costoNum.toFixed(2));

    return {
        redondeo_multiplo: multiploNum,
        precio_base_redondeado: precioBaseRedondeado,
        precio_sugerido: formatearCentavosADecimal(precioSugeridoCentavos),
        competencia_cantidad: compCentavos.length,
        competencia_minimo: competenciaMinimo,
        competencia_promedio: competenciaPromedio,
        acotado_por: acotadoPor,
        alerta_bajo_costo: precioSugeridoCentavos < costoCentavos,
    };
};

/**
 * Devuelve una descripción clara del criterio aplicado al precio sugerido.
 */
export const describirAcotamientoSugerido = (sugerencia = {}) => {
    if (!sugerencia || typeof sugerencia !== 'object') {
        return 'Sin cálculo';
    }
    const multiplo = Number(sugerencia.redondeo_multiplo || 50);
    if (sugerencia.acotado_por === 'PROMEDIO') {
        return 'Acotado al promedio de competencia';
    }
    if (sugerencia.acotado_por === 'MINIMO') {
        return 'Ajustado al mínimo de competencia';
    }
    return `Redondeado a múltiplos de $${multiplo}`;
};

// ============================================================
// CONTROL DE STOCK REAL Y ALERTAS DE MÍNIMO (HU12)
// ============================================================
/**
 * Evalúa el estado de stock de un insumo según su stock_actual y stock_minimo.
 * Distingue dos niveles de alerta: 'agotado' (<= 0) y 'bajo' (0 < actual < mínimo).
 */
export const evaluarEstadoStockInsumo = (insumo = {}) => {
    if (!insumo || typeof insumo !== 'object') {
        return { nivel: 'sin_minimo', etiqueta: 'Sin mínimo', esBajo: false, esCritico: false };
    }
    if (insumo.estado_activo === false) {
        return { nivel: 'inactivo', etiqueta: 'Inactivo', esBajo: false, esCritico: false };
    }

    const actual = Number(String(insumo.stock_actual ?? 0).replace(',', '.'));
    const minimo = Number(String(insumo.stock_minimo ?? 0).replace(',', '.'));
    const actualVal = Number.isFinite(actual) ? actual : 0;
    const minimoVal = Number.isFinite(minimo) ? minimo : 0;

    if (minimoVal <= 0) {
        return { nivel: 'sin_minimo', etiqueta: 'Sin mínimo', esBajo: false, esCritico: false };
    }
    if (actualVal <= 0) {
        return { nivel: 'agotado', etiqueta: 'Stock agotado', esBajo: true, esCritico: true };
    }
    if (actualVal < minimoVal || insumo.stock_bajo === true) {
        return { nivel: 'bajo', etiqueta: 'Stock bajo', esBajo: true, esCritico: false };
    }
    return { nivel: 'ok', etiqueta: 'Normal', esBajo: false, esCritico: false };
};

/**
 * Formatea una cantidad de stock junto a su unidad base para mostrar al usuario.
 */
export const formatearCantidadStock = (cantidad, unidadBase = '') => {
    const num = Number(String(cantidad ?? 0).replace(',', '.'));
    const cantTxt = Number.isFinite(num)
        ? num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
        : String(cantidad ?? '0');
    const unidad = String(unidadBase || '').trim();
    return unidad ? `${cantTxt} ${unidad}` : cantTxt;
};

/**
 * Resume cuántos insumos activos están por debajo de su stock mínimo.
 */
export const obtenerResumenStockBajo = (insumos = []) => {
    const lista = Array.isArray(insumos) ? insumos : [];
    const insumosBajos = lista.filter((ins) => {
        if (!ins || ins.estado_activo === false) return false;
        return evaluarEstadoStockInsumo(ins).esBajo;
    });
    return {
        totalBajos: insumosBajos.length,
        insumosBajos,
    };
};

export const COLUMNAS_ORDEN_INSUMOS = Object.freeze([
    'id',
    'nombre',
    'stock_actual',
    'stock_minimo',
    'costo_unitario',
    'estado',
]);

export const COLUMNAS_ORDEN_RECETAS = Object.freeze([
    'nombre',
    'codigo_barras',
    'precio_venta',
    'precio_sugerido',
    'costo_total_calculado',
    'ganancia_bruta',
    'margen_bruto',
]);

export const COLUMNAS_CONFIDENCIALES_RECETAS = Object.freeze([
    'precio_sugerido',
    'costo_total_calculado',
    'ganancia_bruta',
    'margen_bruto',
]);

export const COLUMNAS_ORDEN_TRAZABILIDAD = Object.freeze([
    'fechaIso',
    'tipoEtiqueta',
    'detalle',
    'monto',
    'responsable',
]);

const PRIORIDAD_ESTADO_INSUMO = {
    agotado: 0,
    bajo: 1,
    ok: 2,
    sin_minimo: 3,
    inactivo: 4,
};

const normalizarTextoBusqueda = (valor) =>
    String(valor ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

const parsearNumeroInsumo = (valor) => {
    const numero = Number(String(valor ?? 0).replace(',', '.'));
    return Number.isFinite(numero) ? numero : 0;
};

const parsearNumeroOpcional = (valor) => {
    if (valor === null || valor === undefined || valor === '') {
        return null;
    }
    const numero = Number(String(valor).replace(',', '.'));
    return Number.isFinite(numero) ? numero : null;
};

const compararNumerosOpcionales = (valA, valB, factor = 1) => {
    const numA = parsearNumeroOpcional(valA);
    const numB = parsearNumeroOpcional(valB);
    if (numA === null && numB === null) return 0;
    if (numA === null) return 1;
    if (numB === null) return -1;
    return (numA - numB) * factor;
};

/**
 * Calcula el próximo estado de ordenamiento al hacer clic en una columna de tabla.
 * Si se vuelve a pulsar la columna activa, alterna entre 'asc' y 'desc'.
 */
export const siguienteOrdenTabla = (
    ordenActual = {},
    columna = '',
    columnasPermitidas = COLUMNAS_ORDEN_INSUMOS,
    columnaDefecto = 'nombre'
) => {
    const permitidas =
        Array.isArray(columnasPermitidas) && columnasPermitidas.length > 0
            ? columnasPermitidas
            : COLUMNAS_ORDEN_INSUMOS;
    const defecto = permitidas.includes(columnaDefecto) ? columnaDefecto : permitidas[0];
    const actualColumna = permitidas.includes(ordenActual?.columna)
        ? ordenActual.columna
        : defecto;
    const actualDireccion = ordenActual?.direccion === 'desc' ? 'desc' : 'asc';

    if (!permitidas.includes(columna)) {
        return { columna: actualColumna, direccion: actualDireccion };
    }

    if (actualColumna === columna) {
        return {
            columna,
            direccion: actualDireccion === 'asc' ? 'desc' : 'asc',
        };
    }

    return { columna, direccion: 'asc' };
};

/**
 * Filtra el inventario de insumos por texto (nombre o ID) y/o estado de stock bajo/agotado.
 */
export const filtrarInsumosInventario = (
    insumos = [],
    { texto = '', soloStockBajo = false } = {}
) => {
    const lista = Array.isArray(insumos) ? insumos : [];
    const needle = normalizarTextoBusqueda(texto);

    return lista.filter((ins) => {
        if (!ins || typeof ins !== 'object') return false;
        if (soloStockBajo && !evaluarEstadoStockInsumo(ins).esBajo) {
            return false;
        }
        if (!needle) return true;
        const nombreNorm = normalizarTextoBusqueda(ins.nombre);
        const idNorm = String(ins.id ?? '').toLowerCase();
        return nombreNorm.includes(needle) || idNorm.includes(needle);
    });
};

/**
 * Devuelve una copia ordenada del inventario de insumos según columna y dirección.
 */
export const ordenarInsumosInventario = (insumos = [], orden = {}) => {
    const lista = Array.isArray(insumos) ? [...insumos] : [];
    const columna = COLUMNAS_ORDEN_INSUMOS.includes(orden?.columna) ? orden.columna : 'nombre';
    const factor = orden?.direccion === 'desc' ? -1 : 1;

    return lista.sort((a, b) => {
        const insA = a || {};
        const insB = b || {};
        let cmp = 0;

        switch (columna) {
            case 'id':
                cmp = parsearNumeroInsumo(insA.id) - parsearNumeroInsumo(insB.id);
                break;
            case 'stock_actual':
                cmp =
                    parsearNumeroInsumo(insA.stock_actual) -
                    parsearNumeroInsumo(insB.stock_actual);
                break;
            case 'stock_minimo':
                cmp =
                    parsearNumeroInsumo(insA.stock_minimo) -
                    parsearNumeroInsumo(insB.stock_minimo);
                break;
            case 'costo_unitario':
                cmp =
                    parsearNumeroInsumo(insA.costo_unitario) -
                    parsearNumeroInsumo(insB.costo_unitario);
                break;
            case 'estado': {
                const nivelA = evaluarEstadoStockInsumo(insA).nivel;
                const nivelB = evaluarEstadoStockInsumo(insB).nivel;
                cmp =
                    (PRIORIDAD_ESTADO_INSUMO[nivelA] ?? 99) -
                    (PRIORIDAD_ESTADO_INSUMO[nivelB] ?? 99);
                break;
            }
            case 'nombre':
            default:
                cmp = String(insA.nombre || '').localeCompare(String(insB.nombre || ''), 'es', {
                    sensitivity: 'base',
                });
                break;
        }

        if (cmp !== 0) {
            return cmp * factor;
        }

        const cmpNombre = String(insA.nombre || '').localeCompare(String(insB.nombre || ''), 'es', {
            sensitivity: 'base',
        });
        if (cmpNombre !== 0) {
            return cmpNombre;
        }
        return parsearNumeroInsumo(insA.id) - parsearNumeroInsumo(insB.id);
    });
};

/**
 * Filtra y ordena productos de la tabla Recetas & Rentabilidad.
 * Si el usuario no tiene permiso para ver costos, las columnas confidenciales caen a orden por nombre.
 */
export const filtrarYOrdenarRecetas = (
    productos = [],
    {
        texto = '',
        orden = { columna: 'nombre', direccion: 'asc' },
        puedeVerCostos = true,
    } = {}
) => {
    const lista = Array.isArray(productos) ? productos : [];
    const needle = normalizarTextoBusqueda(texto);

    const filtrados = needle
        ? lista.filter((p) => {
              if (!p || typeof p !== 'object') return false;
              const nombreNorm = normalizarTextoBusqueda(p.nombre);
              const codigoNorm = normalizarTextoBusqueda(p.codigo_barras);
              return nombreNorm.includes(needle) || codigoNorm.includes(needle);
          })
        : [...lista];

    const colSolicitada = COLUMNAS_ORDEN_RECETAS.includes(orden?.columna)
        ? orden.columna
        : 'nombre';
    const columna =
        !puedeVerCostos && COLUMNAS_CONFIDENCIALES_RECETAS.includes(colSolicitada)
            ? 'nombre'
            : colSolicitada;
    const factor = orden?.direccion === 'desc' ? -1 : 1;

    return filtrados.sort((a, b) => {
        const prodA = a || {};
        const prodB = b || {};
        let cmp = 0;

        switch (columna) {
            case 'codigo_barras': {
                const codA = String(prodA.codigo_barras || '').trim();
                const codB = String(prodB.codigo_barras || '').trim();
                if (!codA && !codB) cmp = 0;
                else if (!codA) return 1;
                else if (!codB) return -1;
                else cmp = codA.localeCompare(codB, 'es', { sensitivity: 'base' }) * factor;
                break;
            }
            case 'precio_venta':
                cmp = compararNumerosOpcionales(prodA.precio_venta, prodB.precio_venta, factor);
                break;
            case 'precio_sugerido':
                cmp = compararNumerosOpcionales(
                    prodA.precio_sugerido,
                    prodB.precio_sugerido,
                    factor
                );
                break;
            case 'costo_total_calculado':
                cmp = compararNumerosOpcionales(
                    prodA.costo_total_calculado,
                    prodB.costo_total_calculado,
                    factor
                );
                break;
            case 'ganancia_bruta': {
                const ganA =
                    prodA.ganancia_bruta ??
                    (parsearNumeroOpcional(prodA.costo_total_calculado) !== null
                        ? parsearNumeroInsumo(prodA.precio_venta) -
                          parsearNumeroInsumo(prodA.costo_total_calculado)
                        : null);
                const ganB =
                    prodB.ganancia_bruta ??
                    (parsearNumeroOpcional(prodB.costo_total_calculado) !== null
                        ? parsearNumeroInsumo(prodB.precio_venta) -
                          parsearNumeroInsumo(prodB.costo_total_calculado)
                        : null);
                cmp = compararNumerosOpcionales(ganA, ganB, factor);
                break;
            }
            case 'margen_bruto': {
                const calcMargen = (prod) => {
                    if (parsearNumeroOpcional(prod.margen_bruto) !== null) {
                        return parsearNumeroOpcional(prod.margen_bruto);
                    }
                    const costo = parsearNumeroOpcional(prod.costo_total_calculado);
                    const precio = parsearNumeroOpcional(prod.precio_venta);
                    if (costo !== null && precio !== null && precio > 0) {
                        return (precio - costo) / precio;
                    }
                    return null;
                };
                cmp = compararNumerosOpcionales(calcMargen(prodA), calcMargen(prodB), factor);
                break;
            }
            case 'nombre':
            default:
                cmp =
                    String(prodA.nombre || '').localeCompare(String(prodB.nombre || ''), 'es', {
                        sensitivity: 'base',
                    }) * factor;
                break;
        }

        if (cmp !== 0) {
            return cmp;
        }

        const cmpNombre = String(prodA.nombre || '').localeCompare(
            String(prodB.nombre || ''),
            'es',
            { sensitivity: 'base' }
        );
        if (cmpNombre !== 0) {
            return cmpNombre;
        }
        return parsearNumeroInsumo(prodA.id) - parsearNumeroInsumo(prodB.id);
    });
};

const extraerValorNumericoTrazabilidad = (montoCantidad) => {
    const texto = String(montoCantidad ?? '').trim();
    if (!texto || texto.toLowerCase().includes('confidencial')) {
        return null;
    }
    const sinMoneda = texto.replace(/\$/g, '').trim();
    const normalizado = sinMoneda.includes(',')
        ? sinMoneda.replace(/\./g, '').replace(',', '.')
        : sinMoneda;
    const match = normalizado.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const num = Number(match[0]);
    return Number.isFinite(num) ? num : null;
};

/**
 * Ordena los registros unificados de Trazabilidad en Reportes por columna y dirección.
 */
export const ordenarRegistrosTrazabilidad = (
    registros = [],
    orden = { columna: 'fechaIso', direccion: 'desc' }
) => {
    const lista = Array.isArray(registros) ? [...registros] : [];
    const columna = COLUMNAS_ORDEN_TRAZABILIDAD.includes(orden?.columna)
        ? orden.columna
        : 'fechaIso';
    const factor = orden?.direccion === 'asc' ? 1 : -1;

    return lista.sort((a, b) => {
        const regA = a || {};
        const regB = b || {};
        let cmp = 0;

        switch (columna) {
            case 'tipoEtiqueta':
                cmp =
                    String(regA.tipoEtiqueta || '').localeCompare(
                        String(regB.tipoEtiqueta || ''),
                        'es',
                        { sensitivity: 'base' }
                    ) * factor;
                break;
            case 'detalle':
                cmp =
                    String(regA.detalle || '').localeCompare(String(regB.detalle || ''), 'es', {
                        sensitivity: 'base',
                    }) * factor;
                break;
            case 'monto':
                cmp = compararNumerosOpcionales(
                    extraerValorNumericoTrazabilidad(regA.montoCantidad),
                    extraerValorNumericoTrazabilidad(regB.montoCantidad),
                    factor
                );
                break;
            case 'responsable':
                cmp =
                    String(regA.responsable || '').localeCompare(
                        String(regB.responsable || ''),
                        'es',
                        { sensitivity: 'base' }
                    ) * factor;
                break;
            case 'fechaIso':
            default: {
                const msA = regA.fechaIso ? Date.parse(regA.fechaIso) : Number.NaN;
                const msB = regB.fechaIso ? Date.parse(regB.fechaIso) : Number.NaN;
                cmp = compararNumerosOpcionales(
                    Number.isFinite(msA) ? msA : null,
                    Number.isFinite(msB) ? msB : null,
                    factor
                );
                break;
            }
        }

        if (cmp !== 0) {
            return cmp;
        }
        const msA = regA.fechaIso ? Date.parse(regA.fechaIso) : 0;
        const msB = regB.fechaIso ? Date.parse(regB.fechaIso) : 0;
        return (Number.isFinite(msB) ? msB : 0) - (Number.isFinite(msA) ? msA : 0);
    });
};

/**
 * Calcula el vuelto en centavos enteros para pagos en efectivo en el POS.
 * Acepta cualquier monto ingresado manualmente por el cajero sin usar aritmética float.
 */
export const calcularVueltoEfectivo = (totalCentavos = 0, montoRecibidoRaw = '') => {
    const vacio =
        montoRecibidoRaw === '' ||
        montoRecibidoRaw === null ||
        montoRecibidoRaw === undefined ||
        (typeof montoRecibidoRaw === 'string' && montoRecibidoRaw.trim() === '');

    if (vacio) {
        return {
            estado: 'vacio',
            recibidoCentavos: 0,
            diferenciaCentavos: 0,
            vueltoDecimal: '0.00',
            faltanteDecimal: '0.00',
        };
    }

    const numeroRecibido = Number(String(montoRecibidoRaw).trim().replace(',', '.'));
    if (!Number.isFinite(numeroRecibido) || numeroRecibido < 0) {
        return {
            estado: 'invalido',
            recibidoCentavos: 0,
            diferenciaCentavos: 0,
            vueltoDecimal: '0.00',
            faltanteDecimal: '0.00',
        };
    }

    const recibidoCentavos = convertirMontoACentavos(numeroRecibido);
    const total = Number.isFinite(totalCentavos) && totalCentavos > 0 ? Math.round(totalCentavos) : 0;

    if (total <= 0) {
        return {
            estado: 'sin_total',
            recibidoCentavos,
            diferenciaCentavos: recibidoCentavos,
            vueltoDecimal: formatearCentavosADecimal(recibidoCentavos),
            faltanteDecimal: '0.00',
        };
    }

    if (recibidoCentavos < total) {
        return {
            estado: 'insuficiente',
            recibidoCentavos,
            diferenciaCentavos: recibidoCentavos - total,
            vueltoDecimal: '0.00',
            faltanteDecimal: formatearCentavosADecimal(total - recibidoCentavos),
        };
    }

    return {
        estado: 'ok',
        recibidoCentavos,
        diferenciaCentavos: recibidoCentavos - total,
        vueltoDecimal: formatearCentavosADecimal(recibidoCentavos - total),
        faltanteDecimal: '0.00',
    };
};



// ============================================================
// DETECCIÓN REAL DE LA CONEXIÓN (ping a /health)
// navigator.onLine solo dice si hay una red, no si llega al servidor: con
// wifi sin internet o con el servidor caído sigue en true. Por eso se
// pregunta periódicamente a la ruta de salud de Django.
// ============================================================
export const RUTA_SALUD_DJANGO = '/health';
export const INTERVALO_PING_CONECTADO_MS = 30000;
export const ESPERA_BASE_REINTENTO_MS = 5000;
export const ESPERA_MAXIMA_REINTENTO_MS = 60000;
export const TIMEOUT_PING_MS = 8000;
// Fallos seguidos antes de declarar el corte: un solo ping perdido
// (un micro-corte del wifi) no tiene que mandar las ventas a la cola.
export const FALLOS_PARA_DECLARAR_CORTE = 2;

export const ESTADO_CONEXION_INICIAL = Object.freeze({
    servidorAlcanzable: true,
    fallosSeguidos: 0,
});

/**
 * Cuánto esperar hasta el próximo ping. Conectado: intervalo fijo.
 * Fallando: espera creciente (5 s, 10 s, 20 s, 40 s…) con tope de 60 s.
 */
export const calcularEsperaProximoPing = (
    fallosSeguidos = 0,
    {
        intervaloConectado = INTERVALO_PING_CONECTADO_MS,
        esperaBase = ESPERA_BASE_REINTENTO_MS,
        esperaMaxima = ESPERA_MAXIMA_REINTENTO_MS,
    } = {}
) => {
    const fallos = Number.isFinite(fallosSeguidos) && fallosSeguidos > 0 ? Math.floor(fallosSeguidos) : 0;
    if (fallos === 0) return intervaloConectado;
    // Se limita el exponente para no generar números gigantes con muchos fallos.
    const exponente = Math.min(fallos - 1, 20);
    return Math.min(esperaBase * 2 ** exponente, esperaMaxima);
};

/**
 * Aplica el resultado de un ping al estado de conexión.
 * Devuelve el estado nuevo y el cambio ocurrido: 'corte', 'vuelta' o null.
 */
export const aplicarResultadoPing = (
    estadoPrevio = ESTADO_CONEXION_INICIAL,
    pingOk,
    fallosParaCorte = FALLOS_PARA_DECLARAR_CORTE
) => {
    const previo = { ...ESTADO_CONEXION_INICIAL, ...(estadoPrevio || {}) };
    if (pingOk) {
        return {
            estado: { servidorAlcanzable: true, fallosSeguidos: 0 },
            cambio: previo.servidorAlcanzable ? null : 'vuelta',
        };
    }
    const fallosSeguidos = previo.fallosSeguidos + 1;
    const servidorAlcanzable = previo.servidorAlcanzable && fallosSeguidos < fallosParaCorte;
    return {
        estado: { servidorAlcanzable, fallosSeguidos },
        cambio: previo.servidorAlcanzable && !servidorAlcanzable ? 'corte' : null,
    };
};

/**
 * Hace un GET a la ruta de salud con timeout. Nunca lanza: devuelve
 * { ok, motivo } con motivo 'ok', 'timeout', 'red' o 'http_<código>'.
 */
export const verificarSaludServidor = async ({
    fetchFn,
    baseUrl,
    timeoutMs = TIMEOUT_PING_MS,
    crearAbortController = () => new AbortController(),
    programar = setTimeout,
    cancelar = clearTimeout,
} = {}) => {
    if (typeof fetchFn !== 'function' || !baseUrl || baseUrl === 'offline') {
        return { ok: false, motivo: 'sin_url' };
    }
    const url = `${String(baseUrl).replace(/\/+$/, '')}${RUTA_SALUD_DJANGO}`;
    const controlador = crearAbortController();
    let vencio = false;
    const temporizador = programar(() => {
        vencio = true;
        controlador.abort();
    }, timeoutMs);
    try {
        // cache: 'no-store' para que ni el navegador ni el SW contesten por el servidor.
        const respuesta = await fetchFn(url, { method: 'GET', cache: 'no-store', signal: controlador.signal });
        if (!respuesta || !respuesta.ok) {
            return { ok: false, motivo: `http_${respuesta?.status ?? 0}` };
        }
        return { ok: true, motivo: 'ok' };
    } catch {
        return { ok: false, motivo: vencio ? 'timeout' : 'red' };
    } finally {
        cancelar(temporizador);
    }
};

/**
 * Hay que trabajar sin conexión si: el usuario lo eligió, el navegador
 * no tiene red, o el ping declaró el servidor inalcanzable.
 */
export const debeTrabajarSinConexion = ({ modoConexion, navegadorEnLinea = true, servidorAlcanzable = true } = {}) =>
    modoConexion === 'offline' || navegadorEnLinea === false || servidorAlcanzable === false;

/**
 * Modo de conexión a partir del interruptor "Trabajar sin conexión".
 * Sin el interruptor, local o nube se deduce de dónde se abrió la página.
 */
export const resolverModoDesdeInterruptor = ({ sinConexion = false, hostname = '' } = {}) => {
    if (sinConexion) return 'offline';
    return hostname === 'localhost' || hostname === '127.0.0.1' ? 'local' : 'cloud';
};

/**
 * Las direcciones de los servidores solo se muestran abriendo la app con
 * ?debug en la URL (soporte técnico); el resto ve solo el interruptor.
 */
export const esVistaDebugConexion = (search = '') => {
    try {
        return new URLSearchParams(search).has('debug');
    } catch {
        return false;
    }
};

// ── Sugerencia automática de reposición (3.1) ─────────────────────────────────

const formatearCantidadLegible = (valor) => {
    const num = Number(valor);
    if (!Number.isFinite(num)) return '0';
    return num.toLocaleString('es-AR', { maximumFractionDigits: 2 });
};

const formatearPesosDesdeCentavos = (centavos) => {
    const entero = Number.isFinite(Number(centavos)) ? Math.round(Number(centavos)) : 0;
    const pesos = entero / 100;
    return `$ ${pesos.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Construye un mensaje listo para copiar y enviar por WhatsApp a proveedores
 * con los insumos sugeridos para reponer stock (3.1).
 */
export const formatearPedidoReposicionWhatsapp = (sugerencia = {}) => {
    const items = Array.isArray(sugerencia?.items) ? sugerencia.items : [];
    const diasAnalisis = Number(sugerencia?.dias_analisis) || 14;
    const diasCobertura = Number(sugerencia?.dias_cobertura) || 7;

    if (items.length === 0) {
        return 'Sin insumos pendientes de reposición: todo el inventario está por encima del stock mínimo.';
    }

    const lineas = [
        '*Pedido de reposición — Sapori Stock*',
        `Cobertura estimada: ${diasCobertura} días (consumo de últimos ${diasAnalisis} días)`,
        '',
    ];

    for (const item of items) {
        const nombre = String(item?.nombre || 'Insumo');
        const cantidad = formatearCantidadLegible(item?.cantidad_sugerida || 0);
        const unidad = String(item?.unidad_base || '').trim();
        const stockActual = formatearCantidadLegible(item?.stock_actual || 0);
        const stockMin = formatearCantidadLegible(item?.stock_minimo || 0);
        const prov = item?.ultimo_proveedor ? ` · Prov.: ${String(item.ultimo_proveedor).trim()}` : '';
        const costoCent = convertirMontoACentavos(item?.costo_estimado || '0');
        const estTexto = costoCent > 0 ? ` · ~${formatearPesosDesdeCentavos(costoCent)}` : '';
        lineas.push(`• ${nombre}: *${cantidad} ${unidad}* (stock ${stockActual}/${stockMin} ${unidad}${prov}${estTexto})`);
    }

    const totalCent = convertirMontoACentavos(sugerencia?.costo_total_estimado || '0');
    lineas.push('');
    lineas.push(`Total estimado: *${formatearPesosDesdeCentavos(totalCent)}* (${items.length} insumo${items.length === 1 ? '' : 's'})`);
    return lineas.join('\n');
};

// ── Carta pública enriquecida (4.1 y 4.2) ─────────────────────────────────────

export const ETIQUETAS_CARTA_OPCIONES = Object.freeze([
    { codigo: 'sin_tacc', etiqueta: 'Sin TACC' },
    { codigo: 'vegano', etiqueta: 'Vegano' },
    { codigo: 'vegetariano', etiqueta: 'Vegetariano' },
    { codigo: 'sin_azucar', etiqueta: 'Sin azúcar' },
    { codigo: 'descafeinado', etiqueta: 'Descafeinado' },
    { codigo: 'nuevo', etiqueta: 'Nuevo' },
]);

/**
 * Permite únicamente rutas locales del mismo origen (`/img/...`) o data URLs de imagen
 * compatibles con la política CSP (`img-src 'self' data:`), evitando URLs externas.
 */
export const esUrlImagenCartaSegura = (url = '') => {
    const limpio = String(url || '').trim();
    if (!limpio) return false;
    if (limpio.startsWith('/') && !limpio.startsWith('//')) {
        return true;
    }
    return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(limpio);
};

/**
 * Filtra productos de la carta pública por texto y categoría, y los agrupa
 * respetando un orden estable por categoría.
 */
export const agruparProductosCartaPublica = (
    productos = [],
    { consulta = '', categoria = 'TODAS' } = {}
) => {
    const lista = Array.isArray(productos) ? productos : [];
    const categoriasSet = new Set();
    for (const p of lista) {
        const cat = String(p?.categoria || '').trim() || 'Clásicos de la casa';
        categoriasSet.add(cat);
    }

    const categoriasDisponibles = Array.from(categoriasSet).sort((a, b) => {
        if (a === 'Clásicos de la casa') return 1;
        if (b === 'Clásicos de la casa') return -1;
        return a.localeCompare(b, 'es');
    });

    const textoNorm = String(consulta || '').trim().toLowerCase();
    const categoriaNorm = String(categoria || 'TODAS').trim() || 'TODAS';

    const filtrados = lista.filter((p) => {
        const cat = String(p?.categoria || '').trim() || 'Clásicos de la casa';
        if (categoriaNorm !== 'TODAS' && cat !== categoriaNorm) {
            return false;
        }
        if (!textoNorm) return true;
        const nombre = String(p?.nombre || '').toLowerCase();
        const desc = String(p?.descripcion_corta || '').toLowerCase();
        const tags = Array.isArray(p?.etiquetas) ? p.etiquetas.join(' ').toLowerCase() : '';
        return (
            nombre.includes(textoNorm) ||
            desc.includes(textoNorm) ||
            cat.toLowerCase().includes(textoNorm) ||
            tags.includes(textoNorm)
        );
    });

    const mapaGrupos = new Map();
    for (const cat of categoriasDisponibles) {
        mapaGrupos.set(cat, []);
    }
    for (const p of filtrados) {
        const cat = String(p?.categoria || '').trim() || 'Clásicos de la casa';
        if (!mapaGrupos.has(cat)) mapaGrupos.set(cat, []);
        mapaGrupos.get(cat).push(p);
    }

    const grupos = [];
    for (const [cat, items] of mapaGrupos.entries()) {
        if (items.length > 0) {
            grupos.push({
                categoria: cat,
                productos: items.sort((a, b) => String(a?.nombre || '').localeCompare(String(b?.nombre || ''), 'es')),
            });
        }
    }

    return {
        categoriasDisponibles,
        grupos,
        totalFiltrados: filtrados.length,
    };
};

// ── Gráficos offline SVG en Reportes & Finanzas (5.2) ─────────────────────────

const ETIQUETAS_MEDIO_PAGO = Object.freeze({
    EFECTIVO: 'Efectivo',
    TARJETA: 'Tarjeta',
    QR: 'QR / Billetera',
    TRANSFERENCIA: 'Transferencia',
});

const COLORES_MEDIO_PAGO = Object.freeze({
    EFECTIVO: '#2E6B47',
    TARJETA: '#B55B1E',
    QR: '#1D6A8A',
    TRANSFERENCIA: '#7B4F9D',
});

const resolverFranjaHoraria = (fechaRaw) => {
    const fecha = new Date(fechaRaw);
    if (Number.isNaN(fecha.getTime())) return 'Sin horario';
    const hora = fecha.getHours();
    if (hora >= 6 && hora < 12) return 'Mañana (06-11)';
    if (hora >= 12 && hora < 16) return 'Mediodía (12-15)';
    if (hora >= 16 && hora < 20) return 'Tarde (16-19)';
    return 'Noche (20-05)';
};

const ORDEN_FRANJAS = [
    'Mañana (06-11)',
    'Mediodía (12-15)',
    'Tarde (16-19)',
    'Noche (20-05)',
];

/**
 * Resume ventas vigentes para gráficos diarios, distribución por medio de pago
 * y volumen por franja horaria usando aritmética entera en centavos.
 */
export const construirDatosGraficosReportes = (ventas = []) => {
    const lista = Array.isArray(ventas) ? ventas : [];
    const porDia = new Map();
    const porMedio = new Map();
    const porFranja = new Map(
        ORDEN_FRANJAS.map((franja) => [franja, { franja, totalCentavos: 0, cantidad: 0 }])
    );

    let totalMediosCentavos = 0;

    for (const v of lista) {
        if (!v || String(v.estado || 'CONFIRMADA').toUpperCase() === 'ANULADA') {
            continue;
        }
        const fechaRaw = v.fecha || v.creado_en || '';
        const fechaObj = new Date(fechaRaw);
        const fechaIso = !Number.isNaN(fechaObj.getTime())
            ? fechaObj.toISOString().slice(0, 10)
            : String(fechaRaw).slice(0, 10) || 'Sin fecha';

        const totalCent = convertirMontoACentavos(v.total || 0);
        const costoCent = convertirMontoACentavos(v.costo_total_snapshot || 0);
        const gananciaCent = totalCent - costoCent;

        if (!porDia.has(fechaIso)) {
            porDia.set(fechaIso, {
                fechaIso,
                etiqueta: /^\d{4}-\d{2}-\d{2}$/.test(fechaIso)
                    ? `${fechaIso.slice(8, 10)}/${fechaIso.slice(5, 7)}`
                    : fechaIso,
                ingresosCentavos: 0,
                gananciaCentavos: 0,
                cantidad: 0,
            });
        }
        const filaDia = porDia.get(fechaIso);
        filaDia.ingresosCentavos += totalCent;
        filaDia.gananciaCentavos += gananciaCent;
        filaDia.cantidad += 1;

        const medioKey = String(v.medio_pago || 'OTRO').toUpperCase();
        if (!porMedio.has(medioKey)) {
            porMedio.set(medioKey, {
                medio: medioKey,
                etiqueta: ETIQUETAS_MEDIO_PAGO[medioKey] || medioKey,
                color: COLORES_MEDIO_PAGO[medioKey] || '#6B5C4E',
                totalCentavos: 0,
                cantidad: 0,
                porcentaje: 0,
            });
        }
        const filaMedio = porMedio.get(medioKey);
        filaMedio.totalCentavos += totalCent;
        filaMedio.cantidad += 1;
        totalMediosCentavos += totalCent;

        const franja = resolverFranjaHoraria(fechaRaw);
        if (porFranja.has(franja)) {
            const filaFranja = porFranja.get(franja);
            filaFranja.totalCentavos += totalCent;
            filaFranja.cantidad += 1;
        }
    }

    const evolucionDiaria = Array.from(porDia.values())
        .sort((a, b) => a.fechaIso.localeCompare(b.fechaIso))
        .slice(-14);

    const mediosPago = Array.from(porMedio.values())
        .sort((a, b) => b.totalCentavos - a.totalCentavos)
        .map((m) => ({
            ...m,
            porcentaje:
                totalMediosCentavos > 0
                    ? Math.round((m.totalCentavos * 1000) / totalMediosCentavos) / 10
                    : 0,
        }));

    const franjasHorarias = Array.from(porFranja.values());

    return {
        evolucionDiaria,
        mediosPago,
        franjasHorarias,
    };
};

/**
 * Renderiza SVG offline de barras diarias comparando Ingresos vs. Ganancia bruta.
 */
export const generarSvgBarrasDiarias = (evolucionDiaria = []) => {
    const datos = Array.isArray(evolucionDiaria) ? evolucionDiaria : [];
    if (datos.length === 0) {
        return '<p class="grafico-vacio">Sin ventas confirmadas en el rango seleccionado.</p>';
    }

    const ancho = 460;
    const alto = 200;
    const padIzq = 18;
    const padDer = 14;
    const padTop = 18;
    const padBase = 36;
    const areaW = ancho - padIzq - padDer;
    const areaH = alto - padTop - padBase;
    const maxVal = Math.max(
        100,
        ...datos.map((d) => Math.max(d.ingresosCentavos || 0, d.gananciaCentavos || 0))
    );
    const slotW = areaW / datos.length;
    const barW = Math.max(6, Math.min(18, Math.floor((slotW - 8) / 2)));

    const barras = datos
        .map((d, idx) => {
            const centroX = padIzq + slotW * idx + slotW / 2;
            const hIng = Math.max(2, Math.round(((d.ingresosCentavos || 0) / maxVal) * areaH));
            const hGan = Math.max(
                d.gananciaCentavos > 0 ? 2 : 0,
                Math.round((Math.max(0, d.gananciaCentavos || 0) / maxVal) * areaH)
            );
            const yIng = padTop + areaH - hIng;
            const yGan = padTop + areaH - hGan;
            const tooltip = `${escaparHtml(d.fechaIso)}: Ingresos ${formatearPesosDesdeCentavos(d.ingresosCentavos)} · Ganancia ${formatearPesosDesdeCentavos(d.gananciaCentavos)} (${d.cantidad} vtas)`;
            return `
                <g>
                    <title>${tooltip}</title>
                    <rect x="${(centroX - barW - 1).toFixed(1)}" y="${yIng}" width="${barW}" height="${hIng}" rx="3" fill="#B55B1E" />
                    <rect x="${(centroX + 1).toFixed(1)}" y="${yGan}" width="${barW}" height="${hGan}" rx="3" fill="#2E6B47" />
                    <text x="${centroX.toFixed(1)}" y="${alto - 14}" text-anchor="middle" font-size="10" fill="#6B5C4E">${escaparHtml(d.etiqueta)}</text>
                </g>
            `;
        })
        .join('');

    return `
        <svg viewBox="0 0 ${ancho} ${alto}" class="grafico-svg-responsivo" role="img" aria-label="Evolución diaria de ingresos y ganancia bruta">
            <line x1="${padIzq}" y1="${padTop + areaH}" x2="${ancho - padDer}" y2="${padTop + areaH}" stroke="#E5DED5" stroke-width="1" />
            ${barras}
        </svg>
    `;
};

/**
 * Renderiza barras proporcionales limpias para distribución por medio de pago (5.2).
 */
export const generarSvgMediosPago = (mediosPago = []) => {
    const datos = Array.isArray(mediosPago) ? mediosPago : [];
    if (datos.length === 0) {
        return '<p class="grafico-vacio">Sin cobros registrados en este período.</p>';
    }

    const filas = datos
        .map((m) => {
            const pct = Math.max(0, Math.min(100, Number(m.porcentaje) || 0));
            return `
                <div class="grafico-barra-fila">
                    <div class="grafico-barra-meta">
                        <span><strong>${escaparHtml(m.etiqueta)}</strong> (${m.cantidad})</span>
                        <span>${escaparHtml(formatearPesosDesdeCentavos(m.totalCentavos))} · ${pct.toFixed(1)}%</span>
                    </div>
                    <div class="grafico-barra-fondo">
                        <div class="grafico-barra-relleno" style="width: ${pct}%; background: ${escaparHtml(m.color || '#B55B1E')};"></div>
                    </div>
                </div>
            `;
        })
        .join('');

    return `<div class="grafico-lista-medios">${filas}</div>`;
};

/**
 * Renderiza SVG de barras de ventas por franja horaria (5.2).
 */
export const generarSvgFranjasHorarias = (franjas = []) => {
    const datos = Array.isArray(franjas) ? franjas : [];
    const totalVentas = datos.reduce((acc, f) => acc + (Number(f.cantidad) || 0), 0);
    if (totalVentas === 0) {
        return '<p class="grafico-vacio">Sin ventas para analizar por franja horaria.</p>';
    }

    const ancho = 420;
    const alto = 180;
    const padIzq = 16;
    const padDer = 16;
    const padTop = 24;
    const padBase = 36;
    const areaW = ancho - padIzq - padDer;
    const areaH = alto - padTop - padBase;
    const maxVal = Math.max(100, ...datos.map((d) => d.totalCentavos || 0));
    const slotW = areaW / datos.length;
    const barW = Math.min(46, Math.floor(slotW * 0.56));

    const barras = datos
        .map((f, idx) => {
            const x = padIzq + slotW * idx + (slotW - barW) / 2;
            const h = f.totalCentavos > 0 ? Math.max(4, Math.round((f.totalCentavos / maxVal) * areaH)) : 2;
            const y = padTop + areaH - h;
            const etiquetaCorta = String(f.franja || '').split(' ')[0];
            return `
                <g>
                    <title>${escaparHtml(f.franja)}: ${formatearPesosDesdeCentavos(f.totalCentavos)} (${f.cantidad} vtas)</title>
                    <rect x="${x.toFixed(1)}" y="${y}" width="${barW}" height="${h}" rx="4" fill="#D9822B" />
                    <text x="${(x + barW / 2).toFixed(1)}" y="${y - 6}" text-anchor="middle" font-size="10" fill="#3D312A">${f.cantidad}</text>
                    <text x="${(x + barW / 2).toFixed(1)}" y="${alto - 14}" text-anchor="middle" font-size="10" fill="#6B5C4E">${escaparHtml(etiquetaCorta)}</text>
                </g>
            `;
        })
        .join('');

    return `
        <svg viewBox="0 0 ${ancho} ${alto}" class="grafico-svg-responsivo" role="img" aria-label="Ventas por franja horaria">
            <line x1="${padIzq}" y1="${padTop + areaH}" x2="${ancho - padDer}" y2="${padTop + areaH}" stroke="#E5DED5" stroke-width="1" />
            ${barras}
        </svg>
    `;
};

// ── Historial de costos por receta (5.3) ──────────────────────────────────────

/**
 * Calcula la variación porcentual entre dos costos monetarios sin usar floats.
 */
export const formatearVariacionCostoPct = (costoAnterior, costoNuevo) => {
    const antCent = convertirMontoACentavos(costoAnterior);
    const nueCent = convertirMontoACentavos(costoNuevo);
    if (antCent <= 0) {
        return nueCent > 0 ? '+100.0%' : '0.0%';
    }
    const diff = nueCent - antCent;
    const decimasPct = Math.round((diff * 1000) / antCent);
    const signo = decimasPct > 0 ? '+' : '';
    return `${signo}${(decimasPct / 10).toFixed(1)}%`;
};

/**
 * Genera el gráfico SVG de línea temporal de evolución de costos de una receta (5.3).
 */
export const generarSvgEvolucionCostos = (historial = []) => {
    const registros = Array.isArray(historial) ? [...historial] : [];
    if (registros.length === 0) {
        return '<p class="grafico-vacio">Todavía no hay cambios de costo registrados para este producto.</p>';
    }

    const cronologico = registros.sort((a, b) => {
        const ta = new Date(a?.createdAt || 0).getTime();
        const tb = new Date(b?.createdAt || 0).getTime();
        return ta - tb;
    });

    const puntos = cronologico.map((reg, idx) => {
        const valorCent = convertirMontoACentavos(reg?.costoNuevo || reg?.costoAnterior || 0);
        const fechaObj = reg?.createdAt ? new Date(reg.createdAt) : null;
        const fechaLabel =
            fechaObj && !Number.isNaN(fechaObj.getTime())
                ? `${String(fechaObj.getDate()).padStart(2, '0')}/${String(fechaObj.getMonth() + 1).padStart(2, '0')}`
                : `#${idx + 1}`;
        return {
            valorCent,
            fechaLabel,
            motivo: String(reg?.motivo || 'Recálculo de costo'),
            variacion: formatearVariacionCostoPct(reg?.costoAnterior, reg?.costoNuevo),
        };
    });

    const ancho = 540;
    const alto = 155;
    const padIzq = 28;
    const padDer = 24;
    const padTop = 20;
    const padBase = 30;
    const areaW = ancho - padIzq - padDer;
    const areaH = alto - padTop - padBase;

    const minVal = Math.min(...puntos.map((p) => p.valorCent));
    const maxVal = Math.max(...puntos.map((p) => p.valorCent));
    const rango = Math.max(100, maxVal - minVal);

    const coords = puntos.map((p, idx) => {
        const x =
            puntos.length === 1
                ? padIzq + areaW / 2
                : padIzq + (areaW * idx) / (puntos.length - 1);
        const y = padTop + areaH - ((p.valorCent - minVal) / rango) * areaH;
        return { ...p, x, y };
    });

    const polyPoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const circulos = coords
        .map(
            (c) => `
            <g>
                <title>${escaparHtml(c.fechaLabel)}: ${formatearPesosDesdeCentavos(c.valorCent)} (${c.variacion}) — ${escaparHtml(c.motivo)}</title>
                <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="#B55B1E" stroke="#FFFFFF" stroke-width="1.5" />
                <text x="${c.x.toFixed(1)}" y="${alto - 10}" text-anchor="middle" font-size="9.5" fill="#6B5C4E">${escaparHtml(c.fechaLabel)}</text>
            </g>
        `
        )
        .join('');

    return `
        <svg viewBox="0 0 ${ancho} ${alto}" class="grafico-svg-responsivo" role="img" aria-label="Evolución histórica del costo de la receta">
            <line x1="${padIzq}" y1="${padTop + areaH}" x2="${ancho - padDer}" y2="${padTop + areaH}" stroke="#E5DED5" stroke-width="1" />
            ${coords.length > 1 ? `<polyline fill="none" stroke="#B55B1E" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${polyPoints}" />` : ''}
            ${circulos}
        </svg>
    `;
};

// ── Datos de contacto y carrito WhatsApp de la Carta Digital (4.3) ───────────

/**
 * Normaliza un número de WhatsApp dejando solo dígitos (entre 8 y 15).
 * Devuelve '' si no cumple el rango mínimo.
 */
export const normalizarNumeroWhatsappCarta = (valor = '') => {
    const digitos = String(valor || '').replace(/\D+/g, '');
    if (digitos.length < 8 || digitos.length > 15) {
        return '';
    }
    return digitos;
};

/**
 * Normaliza un usuario `@cafe` o URL HTTPS de Instagram; devuelve '' si no es válido.
 */
export const normalizarUrlInstagramCarta = (valor = '') => {
    const limpio = String(valor || '').trim();
    if (!limpio) return '';
    const sinArroba = limpio.startsWith('@') ? limpio.slice(1) : limpio;
    if (/^[A-Za-z0-9._]{1,30}$/.test(sinArroba)) {
        return `https://www.instagram.com/${sinArroba}/`;
    }
    const coincidencia = limpio.match(
        /^https:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9._]{1,30})(?:\/.*)?$/i
    );
    if (coincidencia) {
        return `https://www.instagram.com/${coincidencia[1]}/`;
    }
    return '';
};

/**
 * Resuelve horarios, WhatsApp e Instagram priorizando lo persistido en BD (/api/carta-publica/)
 * con respaldo opcional desde `window.__SAPORI_CONFIG__.contactoLocal`.
 */
export const resolverContactoCartaPublica = (contactoApi = null, configGlobal = null) => {
    const fallback = configGlobal?.contactoLocal || {};
    const api = contactoApi || {};

    const horariosAtencion = String(
        api.horarios_atencion || fallback.horariosAtencion || ''
    ).trim();
    const whatsappNumero = normalizarNumeroWhatsappCarta(
        api.whatsapp_numero || fallback.whatsappNumero || ''
    );
    const instagramUrl = normalizarUrlInstagramCarta(
        api.instagram_url || fallback.instagramUrl || ''
    );

    const whatsappChatUrl = whatsappNumero ? `https://wa.me/${whatsappNumero}` : '';
    const tieneContacto = Boolean(horariosAtencion || whatsappChatUrl || instagramUrl);

    return {
        horariosAtencion,
        whatsappNumero,
        whatsappChatUrl,
        instagramUrl,
        tieneContacto,
    };
};

/**
 * Agrega, suma o resta unidades de un producto disponible en el carrito de la carta pública.
 * No permite agregar productos marcados como agotados (`agotado_hoy === true`).
 */
export const agregarAlCarritoCarta = (carritoActual = [], producto, delta = 1) => {
    if (!producto || producto.id === undefined || producto.id === null) {
        return Array.isArray(carritoActual) ? [...carritoActual] : [];
    }
    const lista = Array.isArray(carritoActual) ? carritoActual : [];
    const deltaNum = Math.trunc(Number(delta) || 0);
    if (deltaNum === 0) return [...lista];

    const idProd = Number(producto.id);
    const indice = lista.findIndex((item) => Number(item.id) === idProd);

    if (indice === -1) {
        if (deltaNum < 0 || Boolean(producto.agotado_hoy)) {
            return [...lista];
        }
        return [
            ...lista,
            {
                id: idProd,
                nombre: String(producto.nombre || 'Producto'),
                precioCentavos: convertirMontoACentavos(producto.precio_venta ?? producto.precioCentavos ?? 0),
                cantidad: deltaNum,
            },
        ];
    }

    if (deltaNum > 0 && Boolean(producto.agotado_hoy)) {
        return [...lista];
    }

    const nuevaCantidad = (Number(lista[indice].cantidad) || 0) + deltaNum;
    if (nuevaCantidad <= 0) {
        return lista.filter((item) => Number(item.id) !== idProd);
    }

    return lista.map((item) =>
        Number(item.id) === idProd
            ? {
                  ...item,
                  nombre: String(producto.nombre || item.nombre || 'Producto'),
                  precioCentavos: convertirMontoACentavos(
                      producto.precio_venta ?? item.precioCentavos ?? 0
                  ),
                  cantidad: nuevaCantidad,
              }
            : item
    );
};

/**
 * Sincroniza el carrito guardado con el catálogo actualizado (actualiza nombres/precios
 * y retira productos eliminados o pasados a "Agotado hoy").
 */
export const sincronizarCarritoCartaConCatalogo = (carritoActual = [], productos = []) => {
    const listaCarrito = Array.isArray(carritoActual) ? carritoActual : [];
    const listaProductos = Array.isArray(productos) ? productos : [];
    if (listaCarrito.length === 0) {
        return { carrito: [], quitados: [] };
    }

    const mapa = new Map(listaProductos.map((p) => [Number(p?.id), p]));
    const carrito = [];
    const quitados = [];

    for (const item of listaCarrito) {
        const prod = mapa.get(Number(item?.id));
        if (!prod || Boolean(prod.agotado_hoy)) {
            quitados.push(String(item?.nombre || prod?.nombre || 'Producto'));
            continue;
        }
        const cant = Math.max(1, Math.trunc(Number(item.cantidad) || 1));
        carrito.push({
            id: Number(prod.id),
            nombre: String(prod.nombre || 'Producto'),
            precioCentavos: convertirMontoACentavos(prod.precio_venta),
            cantidad: cant,
        });
    }

    return { carrito, quitados };
};

/**
 * Calcula cantidad total y monto en centavos enteros del carrito de la carta pública.
 */
export const calcularResumenCarritoCarta = (carrito = []) => {
    const lista = Array.isArray(carrito) ? carrito : [];
    let cantidadTotal = 0;
    let totalCentavos = 0;

    for (const item of lista) {
        const cant = Math.max(0, Math.trunc(Number(item?.cantidad) || 0));
        const unitCentavos = Math.max(0, Math.trunc(Number(item?.precioCentavos) || 0));
        cantidadTotal += cant;
        totalCentavos += unitCentavos * cant;
    }

    return {
        cantidadTotal,
        totalCentavos,
        totalDecimal: formatearCentavosADecimal(totalCentavos),
    };
};

/**
 * Valida el formulario de pedido de la carta pública (4.3):
 * Nombre y Dirección obligatorios; Aclaración del pedido (local) e Indicaciones (delivery) opcionales.
 */
export const validarFormularioPedidoCarta = ({
    nombre = '',
    direccion = '',
    aclaracionPedido = '',
    indicacionesEntrega = '',
} = {}) => {
    const nombreLimpio = String(nombre || '').trim();
    const direccionLimpia = String(direccion || '').trim();
    const aclaracionLimpia = String(aclaracionPedido || '').trim();
    const indicacionesLimpias = String(indicacionesEntrega || '').trim();

    const errores = {};
    if (!nombreLimpio) {
        errores.nombre = 'Ingresá tu nombre para armar el pedido.';
    }
    if (!direccionLimpia) {
        errores.direccion = 'Ingresá la dirección de entrega.';
    }

    return {
        valido: Object.keys(errores).length === 0,
        errores,
        datos: {
            nombre: nombreLimpio,
            direccion: direccionLimpia,
            aclaracionPedido: aclaracionLimpia,
            indicacionesEntrega: indicacionesLimpias,
        },
    };
};

/**
 * Transcribe en texto plano el carrito y los datos de entrega para enviar por WhatsApp
 * sin depender de la API de WhatsApp Business (4.3).
 */
export const construirTextoPedidoWhatsappCarta = ({
    carrito = [],
    nombre = '',
    direccion = '',
    aclaracionPedido = '',
    indicacionesEntrega = '',
} = {}) => {
    const lista = Array.isArray(carrito) ? carrito : [];
    if (lista.length === 0) return '';

    const { totalCentavos } = calcularResumenCarritoCarta(lista);
    const lineas = ['Hola! Quiero hacer el siguiente pedido desde la Carta Digital:', ''];

    for (const item of lista) {
        const cant = Math.max(1, Math.trunc(Number(item?.cantidad) || 1));
        const subCentavos = Math.max(0, Math.trunc(Number(item?.precioCentavos) || 0)) * cant;
        lineas.push(
            `• ${cant}x ${String(item?.nombre || 'Producto')} — ${formatearPesosDesdeCentavos(subCentavos)}`
        );
    }

    lineas.push('');
    lineas.push(`Total estimado: ${formatearPesosDesdeCentavos(totalCentavos)}`);

    const validacion = validarFormularioPedidoCarta({
        nombre,
        direccion,
        aclaracionPedido,
        indicacionesEntrega,
    });
    if (validacion.datos.nombre) {
        lineas.push(`Nombre: ${validacion.datos.nombre}`);
    }
    if (validacion.datos.direccion) {
        lineas.push(`Dirección: ${validacion.datos.direccion}`);
    }
    if (validacion.datos.aclaracionPedido) {
        lineas.push(`Aclaración del pedido (local): ${validacion.datos.aclaracionPedido}`);
    }
    if (validacion.datos.indicacionesEntrega) {
        lineas.push(`Indicaciones para la entrega (delivery): ${validacion.datos.indicacionesEntrega}`);
    }

    return lineas.join('\n');
};

/**
 * Construye el enlace oficial `https://wa.me/<numero>?text=...` con el pedido transcripto.
 */
export const construirUrlPedidoWhatsappCarta = (numeroWhatsapp = '', textoPedido = '') => {
    const numero = normalizarNumeroWhatsappCarta(numeroWhatsapp);
    const texto = String(textoPedido || '').trim();
    if (!numero || !texto) return '';
    return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
};


