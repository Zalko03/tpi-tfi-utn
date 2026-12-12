import { jest } from '@jest/globals';

const mockObtenerProductoDjango = jest.fn();
const mockListarHistorialPorProducto = jest.fn();
const mockObtenerUltimoSnapshotPorProducto = jest.fn();

await jest.unstable_mockModule('../../src/clients/django.client.js', () => ({
    obtenerProductoDjango: mockObtenerProductoDjango,
}));

await jest.unstable_mockModule('../../src/repositories/historialPrecio.repository.js', () => ({
    listarHistorialPorProducto: mockListarHistorialPorProducto,
}));

await jest.unstable_mockModule('../../src/repositories/snapshotCosteo.repository.js', () => ({
    obtenerUltimoSnapshotPorProducto: mockObtenerUltimoSnapshotPorProducto,
}));

const { obtenerResumenCostoProducto } = await import(
    '../../src/controllers/productoResumen.controller.js'
);

const crearResMock = () => {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
    return res;
};

describe('Unit Tests - Controlador productoResumen (?limite= para 5.3)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockObtenerProductoDjango.mockResolvedValue({ id: 7, nombre: 'Flat White' });
        mockListarHistorialPorProducto.mockResolvedValue({ datos: [{ costoNuevo: '900.00' }] });
        mockObtenerUltimoSnapshotPorProducto.mockResolvedValue({ id: 'snap-1' });
    });

    test('usa limite = 15 por defecto cuando no se informa o es inválido', async () => {
        for (const limiteQuery of [undefined, '', 'abc', '0', '-5', '12.5']) {
            jest.clearAllMocks();
            mockObtenerProductoDjango.mockResolvedValue({ id: 7, nombre: 'Flat White' });
            mockListarHistorialPorProducto.mockResolvedValue({ datos: [] });
            mockObtenerUltimoSnapshotPorProducto.mockResolvedValue(null);

            const req = { params: { id: '7' }, query: limiteQuery !== undefined ? { limite: limiteQuery } : {} };
            const res = crearResMock();
            const next = jest.fn();

            await obtenerResumenCostoProducto(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(mockListarHistorialPorProducto).toHaveBeenCalledWith('7', { limite: 15 });
            expect(res.statusCode).toBe(200);
        }
    });

    test('respeta limite entero válido y lo acota a un máximo de 50', async () => {
        const resValido = crearResMock();
        await obtenerResumenCostoProducto({ params: { id: '7' }, query: { limite: '25' } }, resValido, jest.fn());
        expect(mockListarHistorialPorProducto).toHaveBeenCalledWith('7', { limite: 25 });

        jest.clearAllMocks();
        mockObtenerProductoDjango.mockResolvedValue({ id: 7, nombre: 'Flat White' });
        mockListarHistorialPorProducto.mockResolvedValue({ datos: [] });
        mockObtenerUltimoSnapshotPorProducto.mockResolvedValue(null);

        const resAcotado = crearResMock();
        await obtenerResumenCostoProducto({ params: { id: '7' }, query: { limite: '200' } }, resAcotado, jest.fn());
        expect(mockListarHistorialPorProducto).toHaveBeenCalledWith('7', { limite: 50 });
    });

    test('responde 404 cuando Django devuelve null', async () => {
        mockObtenerProductoDjango.mockResolvedValue(null);
        const res = crearResMock();
        await obtenerResumenCostoProducto({ params: { id: '999' }, query: {} }, res, jest.fn());

        expect(res.statusCode).toBe(404);
        expect(res.body).toEqual({
            mensaje: 'Producto no encontrado en el catálogo',
            detalles: null,
        });
    });
});
