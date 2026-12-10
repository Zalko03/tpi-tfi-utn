"""Tests unitarios de servicio para sugerencia automática de reposición (3.1)."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.insumos.models import Compra, Insumo, MovimientoStock, Proveedor
from apps.insumos.services import generar_sugerencia_reposicion


@pytest.mark.django_db
class TestUnitSugerenciaReposicion:
    def test_devuelve_vacio_si_stock_sano_e_ignora_inactivos_y_sin_minimo(self):
        Insumo.objects.create(
            nombre="Sano",
            unidad_base="g",
            stock_actual=Decimal("500.0000"),
            stock_minimo=Decimal("500.0000"),
            costo_unitario=Decimal("10.0000"),
        )
        Insumo.objects.create(
            nombre="Sin Mínimo",
            unidad_base="un",
            stock_actual=Decimal("0.0000"),
            stock_minimo=Decimal("0.0000"),
            costo_unitario=Decimal("10.0000"),
        )
        Insumo.objects.create(
            nombre="Inactivo",
            unidad_base="ml",
            stock_actual=Decimal("0.0000"),
            stock_minimo=Decimal("1000.0000"),
            costo_unitario=Decimal("10.0000"),
            estado_activo=False,
        )

        res = generar_sugerencia_reposicion(dias_analisis=14, dias_cobertura=7)
        assert res == {
            "dias_analisis": 14,
            "dias_cobertura": 7,
            "total_insumos": 0,
            "costo_total_estimado": "0.00",
            "items": [],
        }

    def test_stock_negativo_consumo_cero_y_ultimo_proveedor_reciente(self):
        prov_viejo = Proveedor.objects.create(nombre="Proveedor Viejo")
        prov_nuevo = Proveedor.objects.create(nombre="Proveedor Nuevo")

        insumo_negativo = Insumo.objects.create(
            nombre="CremaNegativa",
            unidad_base="ml",
            stock_actual=Decimal("-100.0000"),
            stock_minimo=Decimal("300.0000"),
            costo_unitario=Decimal("5.0000"),
        )
        ahora = timezone.now()
        Compra.objects.create(
            proveedor=prov_viejo,
            insumo=insumo_negativo,
            precio_total=Decimal("1000.00"),
            cantidad=Decimal("200.00"),
            unidad="ml",
            costo_unitario_calculado=Decimal("5.0000"),
            fecha=ahora - timedelta(days=5),
        )
        Compra.objects.create(
            proveedor=prov_nuevo,
            insumo=insumo_negativo,
            precio_total=Decimal("1000.00"),
            cantidad=Decimal("200.00"),
            unidad="ml",
            costo_unitario_calculado=Decimal("5.0000"),
            fecha=ahora - timedelta(days=1),
        )
        # Movimiento de ajuste NO cuenta como consumo de VENTA_RECETA
        MovimientoStock.objects.create(
            insumo=insumo_negativo,
            tipo="EGRESO",
            subtipo="AJUSTE_MANUAL",
            cantidad_base=Decimal("500.0000"),
            stock_anterior=Decimal("400.0000"),
            stock_posterior=Decimal("-100.0000"),
            fecha=ahora,
        )

        res = generar_sugerencia_reposicion(dias_analisis=14, dias_cobertura=7)
        assert res["total_insumos"] == 1
        item = res["items"][0]
        assert item["nivel"] == "agotado"
        assert Decimal(item["consumo_diario_promedio"]) == Decimal("0.0000")
        # stock_objetivo = max(300, 0) = 300; faltante = 300 - (-100) = 400
        assert Decimal(item["cantidad_sugerida"]) == Decimal("400.0000")
        assert Decimal(item["costo_estimado"]) == Decimal("2000.00")
        assert item["ultimo_proveedor"] == "Proveedor Nuevo"
        assert res["costo_total_estimado"] == "2000.00"

    def test_validacion_rangos_invalidos(self):
        with pytest.raises(ValueError, match="días de análisis"):
            generar_sugerencia_reposicion(dias_analisis=0, dias_cobertura=7)
        with pytest.raises(ValueError, match="días de análisis"):
            generar_sugerencia_reposicion(dias_analisis=91, dias_cobertura=7)
        with pytest.raises(ValueError, match="días de cobertura"):
            generar_sugerencia_reposicion(dias_analisis=14, dias_cobertura=0)
        with pytest.raises(ValueError, match="días de cobertura"):
            generar_sugerencia_reposicion(dias_analisis=14, dias_cobertura=61)
