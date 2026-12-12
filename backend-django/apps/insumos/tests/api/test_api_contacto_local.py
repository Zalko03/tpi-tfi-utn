"""Tests de API y normalización para datos de atención y contacto público del local (4.3)."""

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from apps.usuarios.constantes import ROL_CAJERO, ROL_DUENIO, ROL_ENCARGADO
from apps.usuarios.services import crear_personal


@pytest.mark.django_db
class TestApiContactoLocal:
    @pytest.fixture
    def client(self):
        return APIClient()

    @pytest.fixture
    def usuarios(self):
        return {
            "duenio": crear_personal(
                datos_usuario={"username": "duenio_contacto", "password": "claveSegura123!"},
                rol=ROL_DUENIO,
            ),
            "encargado": crear_personal(
                datos_usuario={"username": "encargado_contacto", "password": "claveSegura123!"},
                rol=ROL_ENCARGADO,
            ),
            "cajero": crear_personal(
                datos_usuario={"username": "cajero_contacto", "password": "claveSegura123!"},
                rol=ROL_CAJERO,
            ),
        }

    def test_solo_duenio_puede_consultar_y_actualizar_contacto_local(self, client, usuarios):
        # Anónimo -> 401
        assert (
            client.get("/api/configuracion-local/contacto/").status_code
            == status.HTTP_401_UNAUTHORIZED
        )

        # Encargado y Cajero -> 403
        for rol_no_duenio in ("encargado", "cajero"):
            client.force_authenticate(user=usuarios[rol_no_duenio])
            assert (
                client.get("/api/configuracion-local/contacto/").status_code
                == status.HTTP_403_FORBIDDEN
            )
            assert (
                client.put(
                    "/api/configuracion-local/contacto/",
                    {"horarios_atencion": "Lun a Vie"},
                    format="json",
                ).status_code
                == status.HTTP_403_FORBIDDEN
            )

        # Dueño guarda y normaliza WhatsApp e Instagram, y se refleja en GET /api/carta-publica/
        client.force_authenticate(user=usuarios["duenio"])
        res_put = client.put(
            "/api/configuracion-local/contacto/",
            {
                "horarios_atencion": "Lunes a Sábados de 08:00 a 21:00",
                "whatsapp_numero": "+54 9 3777 55-1234",
                "instagram_url": "@sapori_demo",
            },
            format="json",
        )
        assert res_put.status_code == status.HTTP_200_OK
        body = res_put.json()
        assert body["horarios_atencion"] == "Lunes a Sábados de 08:00 a 21:00"
        assert body["whatsapp_numero"] == "5493777551234"
        assert body["instagram_url"] == "https://www.instagram.com/sapori_demo/"

        # Carta pública anónima expone contacto_local sin requerir login
        res_carta = APIClient().get("/api/carta-publica/")
        assert res_carta.status_code == status.HTTP_200_OK
        assert res_carta.json()["contacto_local"] == {
            "horarios_atencion": "Lunes a Sábados de 08:00 a 21:00",
            "whatsapp_numero": "5493777551234",
            "instagram_url": "https://www.instagram.com/sapori_demo/",
            "actualizado_en": body["actualizado_en"],
        }

    def test_rechaza_whatsapp_o_instagram_invalido(self, client, usuarios):
        client.force_authenticate(user=usuarios["duenio"])

        res_wa_mal = client.put(
            "/api/configuracion-local/contacto/",
            {"whatsapp_numero": "123"},
            format="json",
        )
        assert res_wa_mal.status_code == status.HTTP_400_BAD_REQUEST

        res_ig_mal = client.put(
            "/api/configuracion-local/contacto/",
            {"instagram_url": "https://sitio-externo.com/perfil"},
            format="json",
        )
        assert res_ig_mal.status_code == status.HTTP_400_BAD_REQUEST

        # Vaciar campos también es válido
        res_vacio = client.patch(
            "/api/configuracion-local/contacto/",
            {"horarios_atencion": "", "whatsapp_numero": "", "instagram_url": ""},
            format="json",
        )
        assert res_vacio.status_code == status.HTTP_200_OK
        assert res_vacio.json()["whatsapp_numero"] == ""
        assert res_vacio.json()["instagram_url"] == ""
