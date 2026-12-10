"""Tests de API y cálculo para sugerencia automática de reposición (3.1)."""

from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.insumos.models import Compra, Insumo, MovimientoStock, Proveedor
from apps.usuarios.constantes import ROL_CAJERO, ROL_DUENIO, ROL_ENCARGADO
from apps.usuarios.services import crear_personal


@pytest.mark.django_db
class TestApiSugerenciaReposicion:
    @pytest.fixture
    def client(self):
        return APIClient()

    @pytest.fixture
    def usuarios(self):
        return {
            "duenio": crear_personal(
                datos_usuario={"username": "duenio_repo", "password": "claveSegura123!"},
                rol=ROL_DUENIO,
            ),
            "encargado": crear_personal(
                datos_usuario={"username": "encargado_repo", "password": "claveSegura123!"},
                rol=ROL_ENCARGADO,
            ),
            "cajero": crear_personal(
                datos_usuario={"username": "cajero_repo", "password": "claveSegura123!"},
                rol=ROL_CAJERO,
            ),
        }

    def test_sugerencia_reposicion_respeta_permisos_y_calcula_cobertura(self, client, usuarios):
        prov = Proveedor.objects.create(nombre="Tostadores del Norte")
        insumo_critico = Insumo.objects.create(
            nombre="Café Grano Repo",
            unidad_base="g",
            stock_actual=Decimal("200.0000"),
            stock_minimo=Decimal("1000.0000"),
            costo_unitario=Decimal("20.0000"),
        )
        # Insumo por encima del mínimo no debe incluirse
        Insumo.objects.create(
            nombre="Azúcar Sobra Repo",
            unidad_base="g",
            stock_actual=Decimal("5000.0000"),
            stock_minimo=Decimal("1000.0000"),
            costo_unitario=Decimal("2.0000"),
        )
        Compra.objects.create(
            proveedor=prov,
            insumo=insumo_critico,
            precio_total=Decimal("20000.00"),
            cantidad=Decimal("1000.00"),
            unidad="g",
            costo_unitario_calculado=Decimal("20.0000"),
        )
        # Consumo de 7000 g en 7 días = 1000 g/día -> cobertura de 5 días = 5000 g objetivo -> pedir 4800 g
        MovimientoStock.objects.create(
            insumo=insumo_critico,
            tipo="EGRESO",
            subtipo="VENTA_RECETA",
            cantidad_base=Decimal("7000.0000"),
            stock_anterior=Decimal("7200.0000"),
            stock_posterior=Decimal("200.0000"),
            fecha=timezone.now(),
        )

        # Cajero no tiene insumos.ver -> 403
        client.force_authenticate(user=usuarios["cajero"])
        res_cajero = client.get("/api/insumos/sugerencia-reposicion/")
        assert res_cajero.status_code == status.HTTP_403_FORBIDDEN

        # Encargado consulta con cobertura de 5 días
        client.force_authenticate(user=usuarios["encargado"])
        res_ok = client.get("/api/insumos/sugerencia-reposicion/?dias_analisis=7&dias_cobertura=5")
        assert res_ok.status_code == status.HTTP_200_OK
        body = res_ok.json()
        assert body["total_insumos"] == 1
        item = body["items"][0]
        assert item["nombre"] == "Café Grano Repo"
        assert Decimal(item["consumo_diario_promedio"]) == Decimal("1000.0000")
        assert Decimal(item["cantidad_sugerida"]) == Decimal("4800.0000")
        assert Decimal(item["costo_estimado"]) == Decimal("96000.00")
        assert item["ultimo_proveedor"] == "Tostadores del Norte"

        # Validación de rango inválido -> 400
        res_err = client.get("/api/insumos/sugerencia-reposicion/?dias_analisis=0")
        assert res_err.status_code == status.HTTP_400_BAD_REQUEST
