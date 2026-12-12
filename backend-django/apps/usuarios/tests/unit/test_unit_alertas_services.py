"""Tests unitarios de servicios para la bandeja persistente de alertas (2.6)."""

import pytest

from apps.usuarios.constantes import ROL_CAJERO, ROL_DUENIO, ROL_ENCARGADO
from apps.usuarios.models import AlertaLeida, AlertaSistema
from apps.usuarios.services import (
    crear_personal,
    destinatarios_visibles_para_usuario,
    listar_alertas_para_usuario,
    marcar_alertas_leidas,
    registrar_alerta_sistema,
)


@pytest.mark.django_db
class TestUnitAlertasServices:
    def test_destinatarios_visibles_segun_rol_permisos_y_estado(self):
        duenio = crear_personal(
            datos_usuario={"username": "duenio_u_alert", "password": "claveSegura123!"},
            rol=ROL_DUENIO,
        )
        encargado = crear_personal(
            datos_usuario={"username": "encargado_u_alert", "password": "claveSegura123!"},
            rol=ROL_ENCARGADO,
        )
        cajero = crear_personal(
            datos_usuario={"username": "cajero_u_alert", "password": "claveSegura123!"},
            rol=ROL_CAJERO,
        )
        cajero_con_costos = crear_personal(
            datos_usuario={"username": "cajero_costos_u_alert", "password": "claveSegura123!"},
            rol=ROL_CAJERO,
            permisos={"recetas.ver_costos": True},
        )
        inactivo = crear_personal(
            datos_usuario={"username": "inactivo_u_alert", "password": "claveSegura123!"},
            rol=ROL_DUENIO,
        )
        inactivo.is_active = False
        inactivo.save(update_fields=["is_active"])

        assert destinatarios_visibles_para_usuario(None) == set()
        assert destinatarios_visibles_para_usuario(inactivo) == set()
        assert destinatarios_visibles_para_usuario(duenio) == {"STOCK", "COSTOS", "PERSONAL"}
        assert destinatarios_visibles_para_usuario(encargado) == {"STOCK", "COSTOS"}
        assert destinatarios_visibles_para_usuario(cajero) == set()
        assert destinatarios_visibles_para_usuario(cajero_con_costos) == {"COSTOS"}

    def test_registrar_alerta_valida_valores_y_trunca_campos(self):
        assert (
            registrar_alerta_sistema(
                tipo="TIPO_INVALIDO",
                titulo="Error",
            )
            is None
        )
        assert (
            registrar_alerta_sistema(
                tipo="STOCK_BAJO",
                nivel="critico_invalido",
                titulo="Error",
            )
            is None
        )
        assert (
            registrar_alerta_sistema(
                tipo="STOCK_BAJO",
                destinatario="NADIE",
                titulo="Error",
            )
            is None
        )

        alerta = registrar_alerta_sistema(
            tipo="STOCK_BAJO",
            nivel="advertencia",
            destinatario="STOCK",
            titulo="T" * 250,
            detalle="D" * 400,
            referencia_tipo="R" * 80,
            referencia_id=12,
            datos="no_es_dict",
        )
        assert alerta is not None
        assert len(alerta.titulo) == 180
        assert len(alerta.detalle) == 300
        assert len(alerta.referencia_tipo) == 40
        assert alerta.datos == {}

    def test_marcar_leidas_parcial_e_idempotente_y_tope_limite(self):
        duenio = crear_personal(
            datos_usuario={"username": "duenio_mark_alert", "password": "claveSegura123!"},
            rol=ROL_DUENIO,
        )
        encargado = crear_personal(
            datos_usuario={"username": "encargado_mark_alert", "password": "claveSegura123!"},
            rol=ROL_ENCARGADO,
        )

        a_stock = registrar_alerta_sistema(
            tipo="STOCK_BAJO",
            nivel="advertencia",
            destinatario="STOCK",
            titulo="Leche bajo mínimo",
        )
        a_costos = registrar_alerta_sistema(
            tipo="MARGEN_BAJO",
            nivel="advertencia",
            destinatario="COSTOS",
            titulo="Margen Latte caído",
        )
        a_personal = registrar_alerta_sistema(
            tipo="PEDIDO_CLAVE",
            nivel="info",
            destinatario="PERSONAL",
            titulo="Pedido de clave",
        )

        # Encargado intenta marcar una de PERSONAL + una de STOCK: solo marca la visible (STOCK)
        assert marcar_alertas_leidas(encargado, alerta_ids=[a_stock.id, a_personal.id]) == 1
        # Segunda llamada es idempotente
        assert marcar_alertas_leidas(encargado, alerta_ids=[a_stock.id]) == 0
        # Alerta no visible del encargado no generó AlertaLeida
        assert not AlertaLeida.objects.filter(usuario=encargado, alerta=a_personal).exists()

        # Límite acotado (mínimo 1) y filtro solo_no_leidas
        res_enc = listar_alertas_para_usuario(encargado, solo_no_leidas=True, limite=0)
        assert res_enc["no_leidas"] == 1
        assert [a.id for a in res_enc["datos"]] == [a_costos.id]

        # Dueño sigue viendo todas sin leer
        res_duenio = listar_alertas_para_usuario(duenio, limite=500)
        assert res_duenio["no_leidas"] == 3
        assert len(res_duenio["datos"]) == 3
        assert AlertaSistema.objects.count() >= 3
