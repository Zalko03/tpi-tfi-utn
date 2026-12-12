"""Tests unitarios de carta pública enriquecida, notificaciones 2.5 y permiso toggle-agotado."""

from decimal import Decimal
from unittest.mock import patch

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from apps.insumos.models import Insumo
from apps.recetas.models import Producto, RecetaItem
from apps.recetas.serializers import ProductoSerializer
from apps.recetas.services import actualizar_y_notificar_costo_producto
from apps.usuarios.constantes import ROL_CAJERO
from apps.usuarios.services import crear_personal


@pytest.mark.django_db
class TestUnitCartaYNotificacionReceta:
    def test_producto_serializer_normaliza_etiquetas_y_valida_imagen_csp(self):
        prod = Producto.objects.create(
            nombre="Torta Unit CSP",
            precio_venta=Decimal("3200.00"),
            estado_activo=True,
        )

        # Normaliza, deduplica y limita a 6 etiquetas; admite data:image/webp;base64
        ser_ok = ProductoSerializer(
            instance=prod,
            data={
                "etiquetas": [" sin_tacc ", "vegano", "sin_tacc", "a", "b", "c", "d", "e"],
                "imagen_url": "data:image/webp;base64,UklGRh4AAABXRUJQ",
            },
            partial=True,
        )
        assert ser_ok.is_valid(), ser_ok.errors
        guardado = ser_ok.save()
        assert guardado.etiquetas == ["sin_tacc", "vegano", "a", "b", "c", "d"]

        # Lista inválida en etiquetas
        ser_mal_tags = ProductoSerializer(
            instance=prod, data={"etiquetas": "sin_tacc"}, partial=True
        )
        assert not ser_mal_tags.is_valid()

        # URLs no permitidas por CSP o inseguras
        for url_invalida in [
            "//cdn.externo.com/img.png",
            "http://localhost/foto.jpg",
            "javascript:alert(1)",
            "data:text/html;base64,PHNjcmlwdD4=",
            "data:image/png;base64," + ("A" * 200010),
        ]:
            ser_img = ProductoSerializer(
                instance=prod,
                data={"imagen_url": url_invalida},
                partial=True,
            )
            assert not ser_img.is_valid(), f"Debió rechazar {url_invalida[:30]}"

    def test_actualizar_y_notificar_solo_emite_cuando_cambia_costo_o_margen(
        self, django_capture_on_commit_callbacks
    ):
        insumo = Insumo.objects.create(
            nombre="Leche Unit Notif",
            unidad_base="ml",
            costo_unitario=Decimal("2.0000"),
        )
        prod = Producto.objects.create(
            nombre="Cortado Unit Notif",
            precio_venta=Decimal("2500.00"),
            estado_activo=True,
        )
        actualizar_y_notificar_costo_producto(prod)

        # Sin cambios no dispara notificar_costos_recalculados_a_node
        with patch("apps.insumos.services.notificar_costos_recalculados_a_node") as mock_noop:
            with django_capture_on_commit_callbacks(execute=True):
                actualizar_y_notificar_costo_producto(prod, motivo="Sin cambios")
            assert mock_noop.call_count == 0

        # Con nuevo ítem de receta cambia el costo y sí notifica en on_commit
        RecetaItem.objects.create(
            producto=prod,
            insumo=insumo,
            cantidad=Decimal("100.0000"),
            unidad="ml",
        )
        with patch("apps.insumos.services.notificar_costos_recalculados_a_node") as mock_emit:
            with django_capture_on_commit_callbacks(execute=True):
                actualizar_y_notificar_costo_producto(prod, motivo="Alta ingrediente")
            assert mock_emit.call_count == 1
            assert mock_emit.call_args.kwargs["motivo"] == "Alta ingrediente"

    def test_toggle_agotado_rechaza_usuario_sin_recetas_editar_ni_ventas_cobrar(self):
        cajero_sin_cobro = crear_personal(
            datos_usuario={"username": "cajero_sin_cobro", "password": "claveSegura123!"},
            rol=ROL_CAJERO,
            permisos={"ventas.cobrar_ticket": False, "recetas.editar": False},
        )
        prod = Producto.objects.create(
            nombre="Budín Restringido",
            precio_venta=Decimal("2100.00"),
            estado_activo=True,
        )
        client = APIClient()
        client.force_authenticate(user=cajero_sin_cobro)
        res = client.post(f"/api/productos/{prod.id}/toggle-agotado/", {}, format="json")
        assert res.status_code == status.HTTP_403_FORBIDDEN
