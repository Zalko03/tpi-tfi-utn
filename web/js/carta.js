import {
    ETIQUETAS_CARTA_OPCIONES,
    agruparProductosCartaPublica,
    esUrlImagenCartaSegura,
    renderizarUbicacionCarta,
} from './logicaPwa.js';

const $ = (id) => document.getElementById(id);

const MAPA_ETIQUETAS_CARTA = new Map(
    ETIQUETAS_CARTA_OPCIONES.map((op) => [op.codigo, op.etiqueta])
);

const estadoCarta = {
    productos: [],
    filtro: '',
    categoriaActiva: 'TODAS',
    cargando: false,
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

            const precioSpan = document.createElement('span');
            precioSpan.className = 'carta-publica-item-precio';
            precioSpan.textContent = formatearPrecioArs(prod.precio_venta);

            li.appendChild(cuerpoDiv);
            li.appendChild(precioSpan);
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

document.addEventListener('DOMContentLoaded', () => {
    $('carta-buscador')?.addEventListener('input', (evento) => {
        estadoCarta.filtro = evento.target.value || '';
        if (!estadoCarta.cargando && $('carta-estado-error')?.hidden) {
            renderizarProductos();
        }
    });

    $('btn-actualizar-carta')?.addEventListener('click', cargarCartaPublica);
    $('btn-reintentar-carta')?.addEventListener('click', cargarCartaPublica);

    inicializarMapaUbicacion();
    cargarCartaPublica();
});
