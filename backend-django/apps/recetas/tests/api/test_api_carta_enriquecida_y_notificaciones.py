"""Tests de API y notificaciones para carta enriquecida (4.1), agotado_hoy (4.2) y 2.5."""

from decimal import Decimal
from unittest.mock import patch

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from apps.insumos.models import Insumo, Proveedor
from apps.insumos.services import registrar_compra_y_actualizar_costo
from apps.recetas.models import Producto, RecetaItem
from apps.usuarios.constantes import ROL_CAJERO, ROL_DUENIO, ROL_ENCARGADO
from apps.usuarios.services import crear_personal


@pytest.mark.django_db
class TestApiCartaEnriquecidaYNotificaciones:
    @pytest.fixture
    def client(self):
        return APIClient()

    @pytest.fixture
    def usuarios(self):
        return {
            "duenio": crear_personal(
                datos_usuario={"username": "duenio_receta_4", "password": "claveSegura123!"},
                rol=ROL_DUENIO,
            ),
            "encargado": crear_personal(
                datos_usuario={"username": "encargado_receta_4", "password": "claveSegura123!"},
                rol=ROL_ENCARGADO,
            ),
            "cajero": crear_personal(
                datos_usuario={"username": "cajero_receta_4", "password": "claveSegura123!"},
                rol=ROL_CAJERO,
            ),
        }

    def test_carta_enriquecida_y_validacion_imagen_csp(self, client, usuarios):
        prod = Producto.objects.create(
            nombre="Cookie Almendras",
            precio_venta=Decimal("2400.00"),
            estado_activo=True,
        )

        client.force_authenticate(user=usuarios["duenio"])

        # URL externa bloqueada por CSP
        res_invalida = client.patch(
            f"/api/productos/{prod.id}/",
            {"imagen_url": "https://externo.ejemplo.com/cookie.jpg"},
            format="json",
        )
        assert res_invalida.status_code == status.HTTP_400_BAD_REQUEST

        # Actualización válida con categoría, descripción, etiquetas y ruta local
        res_ok = client.patch(
            f"/api/productos/{prod.id}/",
            {
                "categoria": "Panadería",
                "descripcion_corta": "Masa artesanal con almendras tostadas",
                "etiquetas": ["sin_tacc", "vegano"],
                "imagen_url": "/img/productos/cookie.webp",
            },
            format="json",
        )
        assert res_ok.status_code == status.HTTP_200_OK

        res_pub = client.get("/api/carta-publica/")
        assert res_pub.status_code == status.HTTP_200_OK
        item = res_pub.json()["datos"][0]
        assert item["categoria"] == "Panadería"
        assert item["descripcion_corta"] == "Masa artesanal con almendras tostadas"
        assert item["etiquetas"] == ["sin_tacc", "vegano"]
        assert item["imagen_url"] == "/img/productos/cookie.webp"
        assert item["agotado_hoy"] is False

    def test_toggle_agotado_hoy_en_recetas_pos_y_carta_publica(self, client, usuarios):
        prod = Producto.objects.create(
            nombre="Croissant Manteca",
            precio_venta=Decimal("2600.00"),
            estado_activo=True,
        )

        # Anónimo rechazado -> 401
        assert (
            client.post(f"/api/productos/{prod.id}/toggle-agotado/").status_code
            == status.HTTP_401_UNAUTHORIZED
        )

        # Cajero sí puede marcar agotado hoy desde POS (ventas.cobrar_ticket)
        client.force_authenticate(user=usuarios["cajero"])
        res_on = client.post(f"/api/productos/{prod.id}/toggle-agotado/", {}, format="json")
        assert res_on.status_code == status.HTTP_200_OK
        assert res_on.json()["agotado_hoy"] is True

        # Se refleja en carta pública
        pub_item = client.get("/api/carta-publica/").json()["datos"][0]
        assert pub_item["agotado_hoy"] is True

        # Encargado rehabilita
        client.force_authenticate(user=usuarios["encargado"])
        res_off = client.post(
            f"/api/productos/{prod.id}/toggle-agotado/",
            {"agotado_hoy": False},
            format="json",
        )
        assert res_off.status_code == status.HTTP_200_OK
        assert res_off.json()["agotado_hoy"] is False

    def test_notifica_costos_recalculados_en_edicion_receta_y_compra_manual(
        self, client, usuarios, django_capture_on_commit_callbacks
    ):
        prov = Proveedor.objects.create(nombre="Molino Demo")
        insumo = Insumo.objects.create(
            nombre="Café Molido Notif",
            unidad_base="g",
            costo_unitario=Decimal("10.0000"),
        )
        prod = Producto.objects.create(
            nombre="Espresso Doble",
            precio_venta=Decimal("3000.00"),
            estado_activo=True,
        )

        client.force_authenticate(user=usuarios["duenio"])

        # Edición de receta vía API dispara notificar_costos_recalculados_a_node (2.5)
        with patch("apps.insumos.services.notificar_costos_recalculados_a_node") as mock_notif:
            with django_capture_on_commit_callbacks(execute=True):
                res_item = client.post(
                    "/api/recetas-items/",
                    {
                        "producto": prod.id,
                        "insumo": insumo.id,
                        "cantidad": "20.0000",
                        "unidad": "g",
                    },
                    format="json",
                )
            assert res_item.status_code == status.HTTP_201_CREATED
            assert mock_notif.call_count == 1
            productos_arg = mock_notif.call_args.args[0]
            assert productos_arg[0]["producto_id"] == prod.id

        # Compra manual también dispara notificar_costos_recalculados_a_node (2.5)
        RecetaItem.objects.filter(producto=prod).update(cantidad=Decimal("20.0000"))
        with patch(
            "apps.insumos.services.notificar_costos_recalculados_a_node"
        ) as mock_compra_notif:
            with django_capture_on_commit_callbacks(execute=True):
                registrar_compra_y_actualizar_costo(
                    proveedor=prov,
                    insumo=insumo,
                    precio_total=Decimal("5000.00"),
                    cantidad=Decimal("250.00"),
                    unidad="g",
                    notificar_node=True,
                )
            assert mock_compra_notif.call_count == 1
            assert mock_compra_notif.call_args.args[0][0]["producto_id"] == prod.id
