import {
    ETIQUETAS_CARTA_OPCIONES,
    agregarAlCarritoCarta,
    agruparProductosCartaPublica,
    calcularResumenCarritoCarta,
    construirTextoPedidoWhatsappCarta,
    construirUrlPedidoWhatsappCarta,
    esUrlImagenCartaSegura,
    renderizarUbicacionCarta,
    resolverContactoCartaPublica,
    sincronizarCarritoCartaConCatalogo,
    validarFormularioPedidoCarta,
} from './logicaPwa.js';

const $ = (id) => document.getElementById(id);

const CLAVE_CARRITO_CARTA = 'sapori_carta_carrito';

const MAPA_ETIQUETAS_CARTA = new Map(
    ETIQUETAS_CARTA_OPCIONES.map((op) => [op.codigo, op.etiqueta])
);

const estadoCarta = {
    productos: [],
    filtro: '',
    categoriaActiva: 'TODAS',
    cargando: false,
    contacto: {
        horariosAtencion: '',
        whatsappNumero: '',
        whatsappChatUrl: '',
        instagramUrl: '',
        tieneContacto: false,
    },
    carrito: [],
};

const leerCarritoSession = () => {
    try {
        const bruto = sessionStorage.getItem(CLAVE_CARRITO_CARTA);
        const parsed = bruto ? JSON.parse(bruto) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const guardarCarritoSession = (carrito) => {
    try {
        sessionStorage.setItem(CLAVE_CARRITO_CARTA, JSON.stringify(carrito || []));
    } catch {
        // Modo privado sin storage disponible
    }
};

const formatearPrecioArs = (valor) => {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) {
        return '$ 0,00';
    }
    return new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency: 'ARS',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(numero);
};

const formatearHoraConsulta = (fecha = new Date()) =>
    fecha.toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    });

const resolverEndpointsCandidatos = () => {
    const configGlobal = window.__SAPORI_CONFIG__ || {};
    const { protocol, hostname, port, origin } = window.location;
    const esLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';

    let djangoGuardado = '';
    try {
        djangoGuardado = localStorage.getItem('sapori_django_url') || '';
    } catch {
        djangoGuardado = '';
    }

    if (djangoGuardado) {
        return [`${djangoGuardado.replace(/\/+$/, '')}/api/carta-publica/`];
    }
    if (configGlobal.DJANGO_API_URL) {
        return [`${String(configGlobal.DJANGO_API_URL).replace(/\/+$/, '')}/api/carta-publica/`];
    }
    if (port === '3000') {
        return [`${protocol}//${hostname}:8000/api/carta-publica/`];
    }
    if (port === '8000') {
        return [`${origin}/api/carta-publica/`];
    }
    if (!esLocalhost) {
        return [
            `${origin}/api/carta-publica/`,
            `${String(configGlobal.urlsNube?.django || 'https://sapori-backend-django.onrender.com').replace(/\/+$/, '')}/api/carta-publica/`,
        ];
    }
    if (port === '' || port === '80' || port === '443') {
        return [`${origin}/api/carta-publica/`];
    }
    return [`${protocol}//${hostname}:8000/api/carta-publica/`];
};

const mostrarEstado = ({ cargando = false, error = '', vacioTitulo = '', vacioDetalle = '' }) => {
    const elCargando = $('carta-estado-cargando');
    const elError = $('carta-estado-error');
    const elVacio = $('carta-estado-vacio');
    const elLista = $('carta-lista-productos');

    if (elCargando) elCargando.hidden = !cargando;
    if (elError) {
        elError.hidden = !error;
        if (error && $('carta-error-mensaje')) {
            $('carta-error-mensaje').textContent = error;
        }
    }
    if (elVacio) {
        elVacio.hidden = !vacioTitulo;
        if (vacioTitulo && $('carta-vacio-titulo')) {
            $('carta-vacio-titulo').textContent = vacioTitulo;
        }
        if ($('carta-vacio-detalle')) {
            $('carta-vacio-detalle').textContent = vacioDetalle || '';
        }
    }
    if (elLista) {
        elLista.hidden = cargando || Boolean(error) || Boolean(vacioTitulo);
    }
};

const renderizarFiltrosCategoria = (categoriasDisponibles = []) => {
    const cont = $('carta-categorias-filtros');
    if (!cont) return;
    cont.innerHTML = '';

    if (categoriasDisponibles.length <= 1) {
        cont.hidden = true;
        return;
    }
    cont.hidden = false;

    const crearChip = (valor, texto) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const activa = estadoCarta.categoriaActiva === valor;
        btn.className = `carta-publica-chip-cat${activa ? ' activa' : ''}`;
        btn.textContent = texto;
        btn.setAttribute('aria-pressed', activa ? 'true' : 'false');
        btn.addEventListener('click', () => {
            estadoCarta.categoriaActiva = valor;
            renderizarProductos();
        });
        return btn;
    };

    cont.appendChild(crearChip('TODAS', 'Todas'));
    for (const cat of categoriasDisponibles) {
        cont.appendChild(crearChip(cat, cat));
    }
};

const renderizarContactoLocal = (contactoApi = null) => {
    const configGlobal = typeof window !== 'undefined' ? window.__SAPORI_CONFIG__ : null;
    const contacto = resolverContactoCartaPublica(contactoApi, configGlobal);
    estadoCarta.contacto = contacto;

    const seccion = $('carta-contacto-local');
    const horariosEl = $('carta-contacto-horarios');
    const linkWa = $('carta-contacto-whatsapp');
    const linkIg = $('carta-contacto-instagram');

    if (horariosEl) {
        horariosEl.hidden = !contacto.horariosAtencion;
        horariosEl.textContent = contacto.horariosAtencion
            ? `Horarios: ${contacto.horariosAtencion}`
            : '';
    }
    if (linkWa) {
        if (contacto.whatsappChatUrl) {
            linkWa.href = contacto.whatsappChatUrl;
            linkWa.hidden = false;
        } else {
            linkWa.removeAttribute('href');
            linkWa.hidden = true;
        }
    }
    if (linkIg) {
        if (contacto.instagramUrl) {
            linkIg.href = contacto.instagramUrl;
            linkIg.hidden = false;
        } else {
            linkIg.removeAttribute('href');
            linkIg.hidden = true;
        }
    }
    if (seccion) {
        seccion.hidden = !contacto.tieneContacto;
    }
};

const mostrarFeedbackPedido = (mensaje = '', tipo = 'error') => {
    const el = $('pedido-carta-feedback');
    if (!el) return;
    if (!mensaje) {
        el.hidden = true;
        el.textContent = '';
        el.className = 'carta-pedido-feedback';
        return;
    }
    el.hidden = false;
    el.textContent = mensaje;
    el.className = `carta-pedido-feedback ${tipo === 'exito' ? 'exito' : 'error'}`;
};

const actualizarBarraYModalCarrito = () => {
    const { cantidadTotal, totalDecimal } = calcularResumenCarritoCarta(estadoCarta.carrito);
    const barra = $('carta-barra-carrito');
    const cantEl = $('carta-carrito-resumen-cant');
    const totalEl = $('carta-carrito-resumen-total');

    if (cantEl) {
        cantEl.textContent =
            cantidadTotal === 1 ? '1 producto en tu pedido' : `${cantidadTotal} productos en tu pedido`;
    }
    if (totalEl) {
        totalEl.textContent = formatearPrecioArs(totalDecimal);
    }
    if (barra) {
        barra.hidden = cantidadTotal === 0;
    }
    document.body.classList.toggle('carta-con-carrito', cantidadTotal > 0);

    const listaModal = $('carta-pedido-items');
    const totalModal = $('carta-pedido-total');
    if (totalModal) {
        totalModal.textContent = formatearPrecioArs(totalDecimal);
    }
    if (!listaModal) return;

    listaModal.innerHTML = '';
    if (estadoCarta.carrito.length === 0) {
        const liVacio = document.createElement('li');
        liVacio.className = 'carta-pedido-item-vacio';
        liVacio.textContent = 'Todavía no agregaste productos a tu pedido.';
        listaModal.appendChild(liVacio);
        return;
    }

    for (const item of estadoCarta.carrito) {
        const li = document.createElement('li');
        li.className = 'carta-pedido-item';

        const info = document.createElement('div');
        info.className = 'carta-pedido-item-info';

        const nombreEl = document.createElement('strong');
        nombreEl.textContent = String(item.nombre || 'Producto');
        info.appendChild(nombreEl);

        const subtotalCent = (Number(item.precioCentavos) || 0) * (Number(item.cantidad) || 0);
        const precioSub = document.createElement('span');
        precioSub.className = 'carta-pedido-item-sub';
        precioSub.textContent = `${formatearPrecioArs((Number(item.precioCentavos) || 0) / 100)} c/u · Subtotal ${formatearPrecioArs(subtotalCent / 100)}`;
        info.appendChild(precioSub);

        const controles = document.createElement('div');
        controles.className = 'carta-cantidad-control';

        const btnMenos = document.createElement('button');
        btnMenos.type = 'button';
        btnMenos.className = 'carta-btn-cant';
        btnMenos.textContent = '−';
        btnMenos.setAttribute('aria-label', `Quitar una unidad de ${item.nombre}`);
        btnMenos.addEventListener('click', () => {
            modificarCantidadCarrito({ id: item.id, nombre: item.nombre, precioCentavos: item.precioCentavos }, -1);
        });

        const spanCant = document.createElement('span');
        spanCant.className = 'carta-cant-valor';
        spanCant.textContent = String(item.cantidad);

        const btnMas = document.createElement('button');
        btnMas.type = 'button';
        btnMas.className = 'carta-btn-cant';
        btnMas.textContent = '+';
        btnMas.setAttribute('aria-label', `Sumar una unidad de ${item.nombre}`);
        btnMas.addEventListener('click', () => {
            modificarCantidadCarrito({ id: item.id, nombre: item.nombre, precioCentavos: item.precioCentavos }, 1);
        });

        controles.appendChild(btnMenos);
        controles.appendChild(spanCant);
        controles.appendChild(btnMas);

        li.appendChild(info);
        li.appendChild(controles);
        listaModal.appendChild(li);
    }
};

const modificarCantidadCarrito = (producto, delta) => {
    estadoCarta.carrito = agregarAlCarritoCarta(estadoCarta.carrito, producto, delta);
    guardarCarritoSession(estadoCarta.carrito);
    actualizarBarraYModalCarrito();
    renderizarProductos();
};

const renderizarProductos = () => {
    const listaEl = $('carta-lista-productos');
    const cantidadEl = $('carta-cantidad');
    if (!listaEl) return;

    const { categoriasDisponibles, grupos, totalFiltrados } = agruparProductosCartaPublica(
        estadoCarta.productos,
        {
            consulta: estadoCarta.filtro,
            categoria: estadoCarta.categoriaActiva,
        }
    );

    if (
        estadoCarta.categoriaActiva !== 'TODAS' &&
        !categoriasDisponibles.includes(estadoCarta.categoriaActiva)
    ) {
        estadoCarta.categoriaActiva = 'TODAS';
    }

    renderizarFiltrosCategoria(categoriasDisponibles);

    if (cantidadEl) {
        const disponiblesActivos = grupos.reduce(
            (acc, g) => acc + g.productos.filter((p) => !p.agotado_hoy).length,
            0
        );
        cantidadEl.textContent =
            totalFiltrados === 1
                ? `1 producto (${disponiblesActivos} disponible)`
                : `${totalFiltrados} productos (${disponiblesActivos} disponibles)`;
    }

    listaEl.innerHTML = '';

    if (estadoCarta.productos.length === 0) {
        mostrarEstado({
            vacioTitulo: 'Todavía no hay productos publicados en la carta.',
            vacioDetalle: 'Consultá en el mostrador o volvé a actualizar en unos minutos.',
        });
        return;
    }

    if (totalFiltrados === 0) {
        mostrarEstado({
            vacioTitulo: `No encontramos "${estadoCarta.filtro.trim() || estadoCarta.categoriaActiva}".`,
            vacioDetalle: 'Probá con otro nombre o borrá la búsqueda para ver toda la carta.',
        });
        return;
    }

    mostrarEstado({});

    for (const grupo of grupos) {
        const grupoLi = document.createElement('li');
        grupoLi.className = 'carta-publica-grupo';

        const tituloGrupo = document.createElement('h2');
        tituloGrupo.className = 'carta-publica-grupo-titulo';
        tituloGrupo.textContent = grupo.categoria;
        grupoLi.appendChild(tituloGrupo);

        const subLista = document.createElement('ul');
        subLista.className = 'carta-publica-grupo-lista';

        for (const prod of grupo.productos) {
            const li = document.createElement('li');
            li.className = `carta-publica-item${prod.agotado_hoy ? ' agotado' : ''}`;

            const cuerpoDiv = document.createElement('div');
            cuerpoDiv.className = 'carta-publica-item-cuerpo';

            if (esUrlImagenCartaSegura(prod.imagen_url)) {
                const img = document.createElement('img');
                img.className = 'carta-publica-item-img';
                img.src = String(prod.imagen_url);
                img.alt = '';
                img.loading = 'lazy';
                cuerpoDiv.appendChild(img);
            }

            const infoDiv = document.createElement('div');
            infoDiv.className = 'carta-publica-item-info';

            const tituloFila = document.createElement('div');
            tituloFila.className = 'carta-publica-item-titulo-fila';

            const nombreSpan = document.createElement('span');
            nombreSpan.className = 'carta-publica-item-nombre';
            nombreSpan.textContent = String(prod.nombre || 'Producto');
            tituloFila.appendChild(nombreSpan);

            if (prod.agotado_hoy) {
                const badgeAgotado = document.createElement('span');
                badgeAgotado.className = 'carta-publica-badge-agotado';
                badgeAgotado.textContent = 'Agotado hoy';
                tituloFila.appendChild(badgeAgotado);
            }

            infoDiv.appendChild(tituloFila);

            if (prod.descripcion_corta) {
                const descP = document.createElement('p');
                descP.className = 'carta-publica-item-desc';
                descP.textContent = String(prod.descripcion_corta);
                infoDiv.appendChild(descP);
            }

            const etiquetas = Array.isArray(prod.etiquetas) ? prod.etiquetas : [];
            if (etiquetas.length > 0) {
                const tagsDiv = document.createElement('div');
                tagsDiv.className = 'carta-publica-item-tags';
                for (const cod of etiquetas) {
                    const pill = document.createElement('span');
                    pill.className = 'carta-publica-tag';
                    pill.textContent = MAPA_ETIQUETAS_CARTA.get(cod) || String(cod);
                    tagsDiv.appendChild(pill);
                }
                infoDiv.appendChild(tagsDiv);
            }

            cuerpoDiv.appendChild(infoDiv);

            const accionCol = document.createElement('div');
            accionCol.className = 'carta-publica-item-accion';

            const precioSpan = document.createElement('span');
            precioSpan.className = 'carta-publica-item-precio';
            precioSpan.textContent = formatearPrecioArs(prod.precio_venta);
            accionCol.appendChild(precioSpan);

            if (!prod.agotado_hoy) {
                const itemEnCarrito = estadoCarta.carrito.find(
                    (it) => Number(it.id) === Number(prod.id)
                );
                const cantActual = itemEnCarrito ? Number(itemEnCarrito.cantidad) || 0 : 0;

                const ctrl = document.createElement('div');
                ctrl.className = 'carta-cantidad-control';

                const btnMenos = document.createElement('button');
                btnMenos.type = 'button';
                btnMenos.className = 'carta-btn-cant';
                btnMenos.textContent = '−';
                btnMenos.disabled = cantActual <= 0;
                btnMenos.setAttribute('aria-label', `Quitar ${prod.nombre} del pedido`);
                btnMenos.addEventListener('click', () => modificarCantidadCarrito(prod, -1));

                const valorEl = document.createElement('span');
                valorEl.className = 'carta-cant-valor';
                valorEl.textContent = String(cantActual);

                const btnMas = document.createElement('button');
                btnMas.type = 'button';
                btnMas.className = 'carta-btn-cant';
                btnMas.textContent = '+';
                btnMas.setAttribute('aria-label', `Agregar ${prod.nombre} al pedido`);
                btnMas.addEventListener('click', () => modificarCantidadCarrito(prod, 1));

                ctrl.appendChild(btnMenos);
                ctrl.appendChild(valorEl);
                ctrl.appendChild(btnMas);
                accionCol.appendChild(ctrl);
            }

            li.appendChild(cuerpoDiv);
            li.appendChild(accionCol);
            subLista.appendChild(li);
        }

        grupoLi.appendChild(subLista);
        listaEl.appendChild(grupoLi);
    }
};

const cargarCartaPublica = async () => {
    if (estadoCarta.cargando) return;
    estadoCarta.cargando = true;

    const btnActualizar = $('btn-actualizar-carta');
    if (btnActualizar) btnActualizar.disabled = true;
    if ($('carta-cantidad')) $('carta-cantidad').textContent = 'Actualizando…';

    mostrarEstado({ cargando: true });

    try {
        const candidatos = resolverEndpointsCandidatos();
        let respuesta = null;

        for (let i = 0; i < candidatos.length; i++) {
            const url = candidatos[i];
            const res = await fetch(url, {
                method: 'GET',
                headers: { Accept: 'application/json' },
            });
            if (res.status === 404 && i < candidatos.length - 1) {
                continue;
            }
            respuesta = res;
            break;
        }

        if (!respuesta) {
            throw new Error('Sin respuesta del servidor');
        }

        if (respuesta.status === 429) {
            mostrarEstado({
                error: 'Hiciste muchas consultas seguidas. Esperá un momento y volvé a probar.',
            });
            if ($('carta-cantidad')) $('carta-cantidad').textContent = 'Consultá de nuevo en breve';
            return;
        }

        if (!respuesta.ok) {
            mostrarEstado({
                error: 'No pudimos cargar la carta ahora. Volvé a intentar en unos segundos.',
            });
            if ($('carta-cantidad')) $('carta-cantidad').textContent = 'Sin conexión con la carta';
            return;
        }

        const data = await respuesta.json();
        const productos = Array.isArray(data)
            ? data
            : Array.isArray(data?.datos)
              ? data.datos
              : [];

        estadoCarta.productos = productos.map((p) => ({
            id: p?.id,
            nombre: String(p?.nombre || ''),
            precio_venta: p?.precio_venta,
            categoria: String(p?.categoria || ''),
            descripcion_corta: String(p?.descripcion_corta || ''),
            etiquetas: Array.isArray(p?.etiquetas) ? p.etiquetas : [],
            imagen_url: String(p?.imagen_url || ''),
            agotado_hoy: Boolean(p?.agotado_hoy),
        }));

        const { carrito: carritoSincronizado } = sincronizarCarritoCartaConCatalogo(
            estadoCarta.carrito,
            estadoCarta.productos
        );
        estadoCarta.carrito = carritoSincronizado;
        guardarCarritoSession(estadoCarta.carrito);
        renderizarContactoLocal(data?.contacto_local || null);
        actualizarBarraYModalCarrito();

        if ($('carta-ultima-consulta')) {
            $('carta-ultima-consulta').textContent = `Actualizado ${formatearHoraConsulta()}`;
        }

        renderizarProductos();
    } catch {
        mostrarEstado({
            error: 'No pudimos conectarnos para traer la carta. Revisá tu internet.',
        });
        if ($('carta-cantidad')) $('carta-cantidad').textContent = 'Sin conexión';
    } finally {
        estadoCarta.cargando = false;
        if (btnActualizar) btnActualizar.disabled = false;
    }
};

const inicializarMapaUbicacion = () => {
    renderizarUbicacionCarta(
        {
            seccion: $('carta-donde-estamos'),
            direccionEl: $('carta-ubicacion-direccion'),
            iframe: $('carta-ubicacion-iframe'),
            enlace: $('carta-ubicacion-link'),
        },
        typeof window !== 'undefined' ? window.__SAPORI_CONFIG__ : null
    );
};

const validarYArmarPedido = () => {
    if (estadoCarta.carrito.length === 0) {
        mostrarFeedbackPedido('Agregá al menos un producto a tu pedido antes de enviarlo.');
        return null;
    }
    const validacion = validarFormularioPedidoCarta({
        nombre: $('input-pedido-nombre')?.value || '',
        direccion: $('input-pedido-direccion')?.value || '',
        aclaracionPedido: $('input-pedido-aclaracion')?.value || '',
        indicacionesEntrega: $('input-pedido-indicaciones')?.value || '',
    });
    if (!validacion.valido) {
        const primerError = validacion.errores.nombre || validacion.errores.direccion;
        mostrarFeedbackPedido(primerError);
        if (validacion.errores.nombre) $('input-pedido-nombre')?.focus();
        else if (validacion.errores.direccion) $('input-pedido-direccion')?.focus();
        return null;
    }
    mostrarFeedbackPedido('');
    return construirTextoPedidoWhatsappCarta({
        carrito: estadoCarta.carrito,
        ...validacion.datos,
    });
};

const cerrarModalPedido = () => {
    const modal = $('modal-pedido-carta');
    if (modal) modal.hidden = true;
    mostrarFeedbackPedido('');
};

document.addEventListener('DOMContentLoaded', () => {
    estadoCarta.carrito = leerCarritoSession();
    renderizarContactoLocal(null);
    actualizarBarraYModalCarrito();

    $('carta-buscador')?.addEventListener('input', (evento) => {
        estadoCarta.filtro = evento.target.value || '';
        if (!estadoCarta.cargando && $('carta-estado-error')?.hidden) {
            renderizarProductos();
        }
    });

    $('btn-actualizar-carta')?.addEventListener('click', cargarCartaPublica);
    $('btn-reintentar-carta')?.addEventListener('click', cargarCartaPublica);

    $('btn-abrir-pedido-carta')?.addEventListener('click', () => {
        actualizarBarraYModalCarrito();
        mostrarFeedbackPedido('');
        const modal = $('modal-pedido-carta');
        if (modal) modal.hidden = false;
    });

    $('btn-cerrar-pedido-carta')?.addEventListener('click', cerrarModalPedido);
    $('modal-pedido-carta')?.addEventListener('click', (evento) => {
        if (evento.target === $('modal-pedido-carta')) {
            cerrarModalPedido();
        }
    });

    $('btn-vaciar-pedido-carta')?.addEventListener('click', () => {
        estadoCarta.carrito = [];
        guardarCarritoSession([]);
        actualizarBarraYModalCarrito();
        renderizarProductos();
        cerrarModalPedido();
    });

    $('btn-copiar-pedido-carta')?.addEventListener('click', async () => {
        const texto = validarYArmarPedido();
        if (!texto) return;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(texto);
                mostrarFeedbackPedido('Pedido copiado. Ya podés pegarlo en WhatsApp.', 'exito');
            } else {
                mostrarFeedbackPedido('Tu navegador no permite copiar automáticamente.');
            }
        } catch {
            mostrarFeedbackPedido('No pudimos copiar al portapapeles.');
        }
    });

    $('form-pedido-carta')?.addEventListener('submit', (evento) => {
        evento.preventDefault();
        const texto = validarYArmarPedido();
        if (!texto) return;
        const urlWa = construirUrlPedidoWhatsappCarta(estadoCarta.contacto.whatsappNumero, texto);
        if (!urlWa) {
            mostrarFeedbackPedido(
                'El local todavía no configuró su número de WhatsApp. Podés usar "Copiar pedido" para enviarlo manualmente.'
            );
            return;
        }
        window.open(urlWa, '_blank', 'noopener,noreferrer');
    });

    inicializarMapaUbicacion();
    cargarCartaPublica();
});
