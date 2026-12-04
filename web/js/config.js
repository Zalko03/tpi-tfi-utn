/**
 * Configuración pública del sitio web (carta digital y endpoints).
 * Para ocultar la sección del mapa en la carta, dejá embedUrl, latitud y longitud en null.
 */
window.__SAPORI_CONFIG__ = {
    ...(window.__SAPORI_CONFIG__ || {}),
    // Backends publicados en Render (modo nube). Si Render asigna otros nombres, cambialos acá
    // y en la CSP: vercel.json, web/nginx.conf y backend-node/app.js (connect-src, con https y wss).
    urlsNube: {
        django: 'https://sapori-backend-django.onrender.com',
        node: 'https://sapori-backend-node.onrender.com',
    },
    ubicacionLocal: {
        // Dirección real del local (Google Maps: "Sapori Café, Mariano I. Loza 475, Goya").
        direccion: 'Mariano I. Loza 475, Goya, Corrientes',
        embedUrl:
            'https://www.google.com/maps/embed?pb=!1m14!1m8!1m3!1d435.58864299893713!2d-59.264040467073016!3d-29.143768201097792!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x944e85a2adabc663%3A0xa32aac9d2c017a8!2sSapori%20Caf%C3%A9!5e0!3m2!1ses-419!2sar!4v1796381517048!5m2!1ses-419!2sar',
        latitud: -29.143768,
        longitud: -59.26404,
    },
};
