"""Tests de API y servicio para la bandeja persistente de alertas (2.6)."""

from decimal import Decimal

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from apps.insumos.models import Insumo
from apps.insumos.services import notificar_costos_recalculados_a_node, notificar_stock_bajo_alertas
from apps.usuarios.constantes import ROL_CAJERO, ROL_DUENIO, ROL_ENCARGADO
from apps.usuarios.models import AlertaSistema
from apps.usuarios.services import crear_personal, solicitar_restablecimiento_clave


@pytest.mark.django_db
class TestApiAlertasPersistentes:
    @pytest.fixture
    def client(self):
        return APIClient()

    @pytest.fixture
    def usuarios(self):
        duenio = crear_personal(
            datos_usuario={"username": "duenio_alertas", "password": "claveSegura123!"},
            rol=ROL_DUENIO,
        )
        encargado = crear_personal(
            datos_usuario={"username": "encargado_alertas", "password": "claveSegura123!"},
            rol=ROL_ENCARGADO,
        )
        cajero = crear_personal(
            datos_usuario={"username": "cajero_alertas", "password": "claveSegura123!"},
            rol=ROL_CAJERO,
        )
        return {"duenio": duenio, "encargado": encargado, "cajero": cajero}

    def test_alertas_anonimo_devuelve_401(self, client):
        res = client.get("/api/alertas/")
        assert res.status_code == status.HTTP_401_UNAUTHORIZED

    def test_bandeja_filtra_por_destinatario_y_marca_leidas_por_usuario(self, client, usuarios):
        insumo = Insumo.objects.create(
            nombre="Leche Barista Alertas",
            unidad_base="ml",
            stock_actual=Decimal("0.0000"),
            stock_minimo=Decimal("1000.0000"),
        )
        notificar_stock_bajo_alertas(
            [
                {
                    "insumoId": insumo.id,
                    "nombre": insumo.nombre,
                    "stockActual": "0.0000",
                    "stockMinimo": "1000.0000",
                    "unidadBase": insumo.unidad_base,
                }
            ]
        )
        solicitar_restablecimiento_clave("cajero_alertas")
        notificar_costos_recalculados_a_node(
            [
                {
                    "producto_id": 99,
                    "nombre": "Latte Test",
                    "costo_anterior": "1000.0000",
                    "costo_nuevo": "2000.0000",
                    "margen_nuevo": "0.1500",
                    "margen_objetivo": "0.3000",
                    "costo_mano_obra": "100.0000",
                    "costo_descartables": "50.0000",
                    "desglose_insumos": [],
                }
            ],
            motivo="Compra manual de prueba",
        )

        # Dueño ve STOCK_AGOTADO, PEDIDO_CLAVE y MARGEN_BAJO
        client.force_authenticate(user=usuarios["duenio"])
        res_duenio = client.get("/api/alertas/")
        assert res_duenio.status_code == status.HTTP_200_OK
        tipos_duenio = {a["tipo"] for a in res_duenio.json()["datos"]}
        assert {"STOCK_AGOTADO", "PEDIDO_CLAVE", "MARGEN_BAJO"}.issubset(tipos_duenio)
        assert res_duenio.json()["no_leidas"] >= 3

        # Cajero no ve STOCK_AGOTADO ni PEDIDO_CLAVE ni MARGEN_BAJO por defecto
        client.force_authenticate(user=usuarios["cajero"])
        res_cajero = client.get("/api/alertas/")
        assert res_cajero.status_code == status.HTTP_200_OK
        assert res_cajero.json()["datos"] == []
        assert res_cajero.json()["no_leidas"] == 0

        # Encargado ve STOCK_AGOTADO y MARGEN_BAJO pero no PEDIDO_CLAVE (personal.editar es del Dueño)
        client.force_authenticate(user=usuarios["encargado"])
        res_enc = client.get("/api/alertas/")
        tipos_enc = {a["tipo"] for a in res_enc.json()["datos"]}
        assert "STOCK_AGOTADO" in tipos_enc
        assert "PEDIDO_CLAVE" not in tipos_enc

        # Encargado marca leídas solo las suyas; las del Dueño siguen sin leer
        res_marcar = client.post("/api/alertas/marcar-leidas/", {}, format="json")
        assert res_marcar.status_code == status.HTTP_200_OK
        assert res_marcar.json()["marcadas"] >= 1

        res_enc_no_leidas = client.get("/api/alertas/?solo_no_leidas=true")
        assert res_enc_no_leidas.json()["datos"] == []
        assert res_enc_no_leidas.json()["no_leidas"] == 0

        client.force_authenticate(user=usuarios["duenio"])
        res_duenio_despues = client.get("/api/alertas/?solo_no_leidas=true")
        assert res_duenio_despues.json()["no_leidas"] >= 3
        assert AlertaSistema.objects.count() >= 3
