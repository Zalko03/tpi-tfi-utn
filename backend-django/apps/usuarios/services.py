"""
Servicios de lógica de negocio para la administración de personal, roles,
permisos granulares, protección del último Dueño y auditoría (docs/seguridad.md).
"""

import logging
from typing import Any, Dict, Optional

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import update_last_login
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework_simplejwt.settings import api_settings as simplejwt_settings

from apps.usuarios.constantes import (
    PERMISOS_CATALOGO,
    PERMISOS_CRITICOS_ADMINISTRACION,
    ROL_CAJERO,
    ROL_DUENIO,
    ROL_ENCARGADO,
    ROLES_CHOICES,
)
from apps.usuarios.exceptions import ErrorReglaNegocio, ErrorSupervivenciaDuenio
from apps.usuarios.models import (
    AlertaLeida,
    AlertaSistema,
    PedidoRestablecimientoClave,
    PerfilUsuario,
    RegistroAuditoria,
)
from apps.usuarios.tokens import (
    CustomTokenObtainPairSerializer,
    construir_datos_usuario_login,
)

logger = logging.getLogger(__name__)
User = get_user_model()

PERFILES_DEMO_USUARIOS = {
    "duenio": "duenio_demo",
    "encargado": "encargado_demo",
    "cajero": "cajero_demo",
}


def demo_acceso_rapido_habilitado() -> bool:
    """Indica si el acceso rápido de demostración está activo (requiere flag y DEBUG)."""
    return bool(getattr(settings, "DEMO_ACCESO_RAPIDO", False)) and bool(
        getattr(settings, "DEBUG", False)
    )


def autenticar_demo_rapido(perfil: str) -> Dict[str, Any]:
    """
    Emite tokens JWT RS256 para uno de los tres usuarios de demostración
    (`duenio_demo`, `encargado_demo`, `cajero_demo`) solo en modo demostración local.
    """
    if not demo_acceso_rapido_habilitado():
        raise NotFound()

    username = PERFILES_DEMO_USUARIOS.get(perfil)
    if not username:
        raise ErrorReglaNegocio("El perfil de demostración indicado no es válido.")

    try:
        usuario = User.objects.select_related("perfil").get(username=username, is_active=True)
    except User.DoesNotExist:
        raise NotFound()

    refresh = CustomTokenObtainPairSerializer.get_token(usuario)
    if simplejwt_settings.UPDATE_LAST_LOGIN:
        update_last_login(None, usuario)

    return {
        "refresh": str(refresh),
        "access": str(refresh.access_token),
        "usuario": construir_datos_usuario_login(usuario),
    }


def validar_claves_permisos(permisos_dict: Dict[str, Any]) -> None:
    """Valida que todas las claves del diccionario correspondan al catálogo oficial."""
    claves_validas = set(PERMISOS_CATALOGO)
    claves_invalidas = set(permisos_dict.keys()) - claves_validas
    if claves_invalidas:
        raise ErrorReglaNegocio(
            f"Las siguientes claves de permisos no pertenecen al catálogo: {', '.join(sorted(claves_invalidas))}"
        )


def contar_duenios_activos(excluir_usuario_id: Optional[int] = None) -> int:
    """Retorna la cantidad de usuarios activos con rol DUENIO o superusuarios en el sistema."""
    qs = User.objects.filter(
        Q(perfil__rol=ROL_DUENIO) | Q(is_superuser=True),
        is_active=True,
    ).distinct()
    if excluir_usuario_id is not None:
        qs = qs.exclude(id=excluir_usuario_id)
    return qs.count()


def invalidar_tokens_usuario(usuario: Any) -> int:
    """
    Envía a la lista negra (Blacklist) todos los tokens vigentes del usuario.
    Retorna la cantidad de tokens bloqueados.
    """
    try:
        from rest_framework_simplejwt.token_blacklist.models import (
            BlacklistedToken,
            OutstandingToken,
        )

        tokens = OutstandingToken.objects.filter(user=usuario)
        bloqueados = 0
        for token_obj in tokens:
            _, created = BlacklistedToken.objects.get_or_create(token=token_obj)
            if created:
                bloqueados += 1
        return bloqueados
    except Exception as e:
        logger.warning("No se pudieron invalidar tokens para el usuario %s: %s", usuario.id, e)
        return 0


@transaction.atomic
def crear_personal(
    datos_usuario: Dict[str, Any],
    rol: str = ROL_CAJERO,
    permisos: Optional[Dict[str, bool]] = None,
    creado_por: Optional[Any] = None,
    validar_clave: bool = False,
) -> Any:
    """
    Da de alta un nuevo integrante del personal con su rol plantilla y ajustes
    individuales de permisos (HU6).

    `validar_clave` aplica las reglas de contraseña; lo activa el alta desde la API.
    Queda apagado para el seed y los tests, que usan claves cortas de ejemplo.
    """
    username = datos_usuario.get("username")
    password = datos_usuario.get("password")
    email = datos_usuario.get("email", "")
    first_name = datos_usuario.get("first_name", "")
    last_name = datos_usuario.get("last_name", "")

    if not username:
        raise ErrorReglaNegocio("El nombre de usuario es obligatorio.")
    if not password:
        raise ErrorReglaNegocio("La contraseña inicial es obligatoria.")
    if User.objects.filter(username=username).exists():
        raise ErrorReglaNegocio(f"El nombre de usuario '{username}' ya se encuentra registrado.")
    if validar_clave:
        validar_clave_nueva(password, User(username=username, email=email))

    roles_validos = dict(ROLES_CHOICES).keys()
    if rol not in roles_validos:
        raise ErrorReglaNegocio(
            f"Rol inválido: '{rol}'. Opciones válidas: {', '.join(roles_validos)}."
        )

    permisos = permisos or {}
    validar_claves_permisos(permisos)

    # Jerarquía: un operador no puede otorgar permisos que él no posee
    if creado_por and not creado_por.is_superuser:
        perfil_creador = getattr(creado_por, "perfil", None)
        if perfil_creador:
            permisos_creador = perfil_creador.obtener_permisos_completos()
            perfil_temp = PerfilUsuario(rol=rol, permisos=permisos)
            permisos_a_otorgar = perfil_temp.obtener_permisos_activos()
            for perm in permisos_a_otorgar:
                if not permisos_creador.get(perm, False):
                    raise PermissionDenied(
                        f"No podés otorgar el permiso '{perm}' porque no lo tenés en tu cuenta."
                    )

    usuario = User.objects.create_user(
        username=username,
        email=email,
        password=password,
        first_name=first_name,
        last_name=last_name,
        is_active=True,
    )

    PerfilUsuario.objects.create(
        usuario=usuario,
        rol=rol,
        permisos=permisos,
    )

    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=creado_por if (creado_por and creado_por.is_authenticated) else None,
        accion="ALTA_USUARIO",
        detalles={
            "username": usuario.username,
            "rol": rol,
            "permisos_personalizados": permisos,
        },
    )

    return usuario


@transaction.atomic
def actualizar_personal(
    usuario_id: int,
    datos_usuario: Optional[Dict[str, Any]] = None,
    rol: Optional[str] = None,
    permisos: Optional[Dict[str, bool]] = None,
    modificado_por: Optional[Any] = None,
) -> Any:
    """
    Actualiza datos de perfil, rol o permisos granulares de un usuario existente,
    haciendo cumplir la jerarquía de privilegios y la protección del último Dueño activo.
    """
    try:
        usuario = User.objects.select_related("perfil").get(id=usuario_id)
    except User.DoesNotExist:
        raise ErrorReglaNegocio("El usuario especificado no existe.")

    if usuario.is_superuser:
        if modificado_por is not None and not getattr(modificado_por, "is_superuser", False):
            raise ErrorReglaNegocio("No podés modificar la cuenta de un administrador principal.")
        if rol is not None or permisos is not None:
            raise ErrorReglaNegocio(
                "No podés modificar el rol ni los permisos de un administrador principal."
            )

    perfil = getattr(usuario, "perfil", None)
    if perfil is None and not usuario.is_superuser and (rol is not None or permisos is not None):
        perfil = PerfilUsuario(usuario=usuario, rol=ROL_CAJERO, permisos={})

    detalles_cambio: Dict[str, Any] = {}

    # 1. Modificación de datos básicos de Django User
    if datos_usuario:
        for campo in ("email", "first_name", "last_name"):
            if campo in datos_usuario:
                valor_nuevo = datos_usuario[campo]
                setattr(usuario, campo, valor_nuevo)
                detalles_cambio[campo] = valor_nuevo
        usuario.save()

    # 2. Modificación de rol con protección del último Dueño
    if rol and perfil is not None and rol != perfil.rol:
        roles_validos = dict(ROLES_CHOICES).keys()
        if rol not in roles_validos:
            raise ErrorReglaNegocio(f"Rol inválido: '{rol}'.")

        if perfil.rol == ROL_DUENIO and rol != ROL_DUENIO:
            if contar_duenios_activos(excluir_usuario_id=usuario.id) == 0:
                raise ErrorSupervivenciaDuenio(
                    "No se puede cambiar el rol del único Dueño activo en el sistema."
                )

        detalles_cambio["rol_anterior"] = perfil.rol
        detalles_cambio["rol_nuevo"] = rol
        perfil.rol = rol

    # 3. Ajuste de permisos granulares
    if permisos is not None and perfil is not None:
        validar_claves_permisos(permisos)

        # Regla de supervivencia: protección contra remoción de permisos críticos del último Dueño
        if perfil.rol == ROL_DUENIO and contar_duenios_activos(excluir_usuario_id=usuario.id) == 0:
            permisos_criticos_revocados = [
                perm
                for perm, activo in permisos.items()
                if perm in PERMISOS_CRITICOS_ADMINISTRACION and activo is False
            ]
            if permisos_criticos_revocados:
                raise ErrorSupervivenciaDuenio(
                    "No se pueden revocar permisos administrativos críticos al único Dueño activo en el sistema: "
                    + ", ".join(sorted(permisos_criticos_revocados))
                )

        # Regla jerárquica: no otorgar permisos que el operador no posee
        if modificado_por and not modificado_por.is_superuser:
            perfil_operador = getattr(modificado_por, "perfil", None)
            if perfil_operador:
                permisos_operador = perfil_operador.obtener_permisos_completos()
                for clave, valor in permisos.items():
                    if valor and not permisos_operador.get(clave, False):
                        raise PermissionDenied(
                            f"No podés otorgar el permiso '{clave}' porque no lo tenés en tu cuenta."
                        )

        # Merge de personalizaciones existentes con las nuevas
        nuevos_permisos = dict(perfil.permisos)
        nuevos_permisos.update(permisos)
        detalles_cambio["permisos_modificados"] = permisos
        perfil.permisos = nuevos_permisos

    if perfil is not None and (
        perfil.pk is None
        or "rol_nuevo" in detalles_cambio
        or "permisos_modificados" in detalles_cambio
    ):
        perfil.save()

    accion_auditoria = "MODIFICACION_USUARIO"
    if "rol_nuevo" in detalles_cambio:
        accion_auditoria = "CAMBIO_ROL"
    elif "permisos_modificados" in detalles_cambio:
        accion_auditoria = "AJUSTE_PERMISOS"

    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=modificado_por
        if (modificado_por and modificado_por.is_authenticated)
        else None,
        accion=accion_auditoria,
        detalles=detalles_cambio,
    )

    return usuario


@transaction.atomic
def desactivar_personal(
    usuario_id: int,
    motivo: str = "",
    desactivado_por: Optional[Any] = None,
) -> Any:
    """
    Desactiva lógicamente a un usuario (is_active = False), invalida sus tokens
    en la lista negra y protege al último Dueño activo (docs/seguridad.md §3 y §4).
    """
    try:
        usuario = User.objects.select_related("perfil").get(id=usuario_id)
    except User.DoesNotExist:
        raise ErrorReglaNegocio("El usuario especificado no existe.")

    if (
        usuario.is_superuser
        and desactivado_por is not None
        and not getattr(desactivado_por, "is_superuser", False)
    ):
        raise ErrorReglaNegocio("No podés desactivar la cuenta de un administrador principal.")

    if not usuario.is_active:
        return usuario  # Ya se encuentra inactivo

    # Regla de supervivencia del último Dueño o administrador activo
    perfil = getattr(usuario, "perfil", None)
    es_duenio_o_admin = usuario.is_superuser or (perfil is not None and perfil.rol == ROL_DUENIO)
    if es_duenio_o_admin:
        if contar_duenios_activos(excluir_usuario_id=usuario.id) == 0:
            raise ErrorSupervivenciaDuenio(
                "No se puede desactivar al único Dueño activo en el sistema."
            )

    usuario.is_active = False
    usuario.save(update_fields=["is_active"])

    tokens_revocados = invalidar_tokens_usuario(usuario)

    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=desactivado_por
        if (desactivado_por and desactivado_por.is_authenticated)
        else None,
        accion="DESACTIVACION",
        detalles={
            "motivo": motivo or "Desactivación administrativa de personal",
            "tokens_revocados": tokens_revocados,
        },
    )

    return usuario


@transaction.atomic
def activar_personal(
    usuario_id: int,
    activado_por: Optional[Any] = None,
) -> Any:
    """Reactiva un usuario desactivado lógicamente."""
    try:
        usuario = User.objects.select_related("perfil").get(id=usuario_id)
    except User.DoesNotExist:
        raise ErrorReglaNegocio("El usuario especificado no existe.")

    if usuario.is_active:
        return usuario

    usuario.is_active = True
    usuario.save(update_fields=["is_active"])

    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=activado_por if (activado_por and activado_por.is_authenticated) else None,
        accion="ACTIVACION",
        detalles={"mensaje": "Reactivación de cuenta de usuario"},
    )

    return usuario


# --- Contraseñas: cambio propio y restablecimiento ajeno ---

ROLES_RESTABLECIBLES_POR_DUENIO = (ROL_ENCARGADO, ROL_CAJERO)


def validar_clave_nueva(clave: str, usuario: Optional[Any] = None) -> None:
    """
    Aplica AUTH_PASSWORD_VALIDATORS (largo mínimo, claves comunes, solo números y parecido
    al usuario). Junta los mensajes en uno solo para el formato único de error.
    """
    try:
        validate_password(clave, user=usuario)
    except DjangoValidationError as error:
        raise ErrorReglaNegocio(" ".join(error.messages))


def puede_restablecer_clave(operador: Any, objetivo: Any) -> bool:
    """
    Regla de quién restablece la clave de quién. Depende del rol y no de un permiso
    granular, para que no se pueda delegar a un encargado:
    - el superadmin, a cualquiera menos a sí mismo (para la propia usa "cambiar mi clave");
    - un dueño, solo a encargados y cajeros (nunca a otro dueño ni al superadmin).
    """
    if operador is None or not getattr(operador, "is_authenticated", False):
        return False
    if not operador.is_active or operador.id == objetivo.id:
        return False
    if operador.is_superuser:
        return True
    perfil_operador = getattr(operador, "perfil", None)
    if perfil_operador is None or perfil_operador.rol != ROL_DUENIO:
        return False
    if objetivo.is_superuser:
        return False
    perfil_objetivo = getattr(objetivo, "perfil", None)
    return perfil_objetivo is not None and perfil_objetivo.rol in ROLES_RESTABLECIBLES_POR_DUENIO


@transaction.atomic
def cambiar_clave_propia(usuario: Any, clave_actual: str, clave_nueva: str) -> Dict[str, Any]:
    """
    Cambia la contraseña del usuario autenticado. Cierra sus sesiones en los otros
    dispositivos (blacklist de los refresh) y devuelve un par de tokens nuevo para que
    el dispositivo actual siga conectado.
    """
    if not usuario.check_password(clave_actual or ""):
        raise ErrorReglaNegocio("La contraseña actual no es correcta.")
    if clave_actual == clave_nueva:
        raise ErrorReglaNegocio("La contraseña nueva tiene que ser distinta de la actual.")
    validar_clave_nueva(clave_nueva, usuario)

    usuario.set_password(clave_nueva)
    usuario.save(update_fields=["password"])
    sesiones_cerradas = invalidar_tokens_usuario(usuario)

    # La clave nunca va a la auditoría: solo quién y cuántas sesiones se cerraron.
    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=usuario,
        accion="CAMBIO_CLAVE",
        detalles={"username": usuario.username, "sesiones_cerradas": sesiones_cerradas},
    )

    refresh = CustomTokenObtainPairSerializer.get_token(usuario)
    return {
        "refresh": str(refresh),
        "access": str(refresh.access_token),
        "usuario": construir_datos_usuario_login(usuario),
    }


@transaction.atomic
def restablecer_clave(usuario_id: int, clave_nueva: str, restablecido_por: Any) -> Any:
    """
    Fija una contraseña nueva a otra persona (ver puede_restablecer_clave) y cierra todas
    sus sesiones. El access token que ya tenga sigue valiendo hasta que venza (15 min),
    porque Node lo valida por su cuenta con la clave pública.
    """
    try:
        usuario = User.objects.select_related("perfil").get(id=usuario_id)
    except (User.DoesNotExist, ValueError, TypeError):
        raise ErrorReglaNegocio("El usuario especificado no existe.")

    if not puede_restablecer_clave(restablecido_por, usuario):
        raise PermissionDenied("No podés restablecer la contraseña de esta persona.")
    validar_clave_nueva(clave_nueva, usuario)

    usuario.set_password(clave_nueva)
    usuario.save(update_fields=["password"])
    sesiones_cerradas = invalidar_tokens_usuario(usuario)
    PedidoRestablecimientoClave.objects.filter(usuario=usuario, atendido=False).update(
        atendido=True, atendido_en=timezone.now(), atendido_por=restablecido_por
    )

    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=restablecido_por,
        accion="RESTABLECIMIENTO_CLAVE",
        detalles={"username": usuario.username, "sesiones_cerradas": sesiones_cerradas},
    )
    return usuario


@transaction.atomic
def crear_superadmin(username: str, clave: str, email: str = "") -> Any:
    """
    Crea el superadmin. Solo lo usa el comando `crear_superadmin`: la API nunca deja
    marcar is_superuser (es de solo lectura en UsuarioSerializer).
    """
    username = (username or "").strip()
    if not username:
        raise ErrorReglaNegocio("El nombre de usuario es obligatorio.")
    if User.objects.filter(username=username).exists():
        raise ErrorReglaNegocio(f"El usuario '{username}' ya existe. No se modificó nada.")
    validar_clave_nueva(clave, User(username=username, email=email))

    usuario = User.objects.create_superuser(username=username, email=email, password=clave)
    PerfilUsuario.objects.create(usuario=usuario, rol=ROL_DUENIO, permisos={})
    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=None,
        accion="ALTA_USUARIO",
        detalles={"username": username, "superadmin": True, "origen": "comando"},
    )
    return usuario


def solicitar_restablecimiento_clave(username: str) -> None:
    """
    "¿Olvidaste tu contraseña?" desde el login. Si el usuario existe y está activo, deja
    un pedido pendiente (uno solo por persona) y lo audita. No devuelve nada a propósito:
    la vista responde siempre lo mismo para no revelar qué usuarios existen.
    """
    username = (username or "").strip()
    if not username:
        return
    usuario = User.objects.filter(username__iexact=username, is_active=True).first()
    if usuario is None:
        return
    if PedidoRestablecimientoClave.objects.filter(usuario=usuario, atendido=False).exists():
        return
    PedidoRestablecimientoClave.objects.create(usuario=usuario)
    RegistroAuditoria.objects.create(
        usuario_modificado=usuario,
        modificado_por=None,
        accion="PEDIDO_RESTABLECIMIENTO",
        detalles={"username": usuario.username, "origen": "login"},
    )
    registrar_alerta_sistema(
        tipo="PEDIDO_CLAVE",
        titulo=f"Pedido de nueva clave: @{usuario.username}",
        detalle="Solícitó restablecer su contraseña desde el login. Atendelo en Equipo & Permisos.",
        nivel="advertencia",
        destinatario="PERSONAL",
        referencia_tipo="usuario",
        referencia_id=usuario.id,
        datos={"username": usuario.username},
    )


# --- Bandeja persistente de alertas del sistema (2.6) ---

TIPOS_ALERTA_VALIDOS = {"STOCK_BAJO", "STOCK_AGOTADO", "MARGEN_BAJO", "PEDIDO_CLAVE"}
NIVELES_ALERTA_VALIDOS = {"info", "advertencia", "peligro"}
DESTINATARIOS_ALERTA_VALIDOS = {"STOCK", "COSTOS", "PERSONAL"}


def registrar_alerta_sistema(
    *,
    tipo: str,
    titulo: str,
    detalle: str = "",
    nivel: str = "advertencia",
    destinatario: str = "STOCK",
    referencia_tipo: str = "",
    referencia_id: Optional[int] = None,
    datos: Optional[Dict[str, Any]] = None,
) -> Optional[AlertaSistema]:
    """
    Persiste una alerta importante para la bandeja del sistema (2.6).
    Nunca debe interrumpir una operación comercial si falla el guardado.
    """
    if (
        tipo not in TIPOS_ALERTA_VALIDOS
        or nivel not in NIVELES_ALERTA_VALIDOS
        or destinatario not in DESTINATARIOS_ALERTA_VALIDOS
    ):
        return None
    try:
        return AlertaSistema.objects.create(
            tipo=tipo,
            nivel=nivel,
            destinatario=destinatario,
            titulo=str(titulo or "")[:180],
            detalle=str(detalle or "")[:300],
            referencia_tipo=str(referencia_tipo or "")[:40],
            referencia_id=referencia_id,
            datos=datos if isinstance(datos, dict) else {},
        )
    except Exception:
        logger.exception("No se pudo registrar AlertaSistema (%s)", tipo)
        return None


def destinatarios_visibles_para_usuario(usuario: Any) -> set[str]:
    """Determina qué audiencias de alertas puede ver un usuario según su rol y permisos."""
    if usuario is None or not getattr(usuario, "is_authenticated", False) or not usuario.is_active:
        return set()
    if getattr(usuario, "is_superuser", False):
        return set(DESTINATARIOS_ALERTA_VALIDOS)

    perfil = getattr(usuario, "perfil", None)
    if perfil is None:
        return set()

    destinatarios: set[str] = set()
    if perfil.rol in (ROL_DUENIO, ROL_ENCARGADO):
        destinatarios.add("STOCK")
    if perfil.rol == ROL_DUENIO:
        destinatarios.add("PERSONAL")
    if perfil.tiene_permiso("recetas.ver_costos"):
        destinatarios.add("COSTOS")
    return destinatarios


def listar_alertas_para_usuario(
    usuario: Any,
    *,
    solo_no_leidas: bool = False,
    limite: int = 30,
) -> Dict[str, Any]:
    """Lista alertas visibles para el usuario indicando cuáles fueron leídas y el total sin leer."""
    destinatarios = destinatarios_visibles_para_usuario(usuario)
    if not destinatarios:
        return {"datos": [], "no_leidas": 0}

    limite_seguro = max(1, min(int(limite or 30), 100))
    qs_base = AlertaSistema.objects.filter(destinatario__in=destinatarios)
    ids_leidas = set(
        AlertaLeida.objects.filter(usuario=usuario, alerta__destinatario__in=destinatarios).values_list(
            "alerta_id", flat=True
        )
    )
    no_leidas = qs_base.exclude(id__in=ids_leidas).count()

    qs_resultado = qs_base.exclude(id__in=ids_leidas) if solo_no_leidas else qs_base
    alertas = list(qs_resultado.order_by("-creada_en", "-id")[:limite_seguro])
    for alerta in alertas:
        alerta.leida = alerta.id in ids_leidas

    return {"datos": alertas, "no_leidas": no_leidas}


@transaction.atomic
def marcar_alertas_leidas(
    usuario: Any,
    alerta_ids: Optional[list[int]] = None,
) -> int:
    """Marca como leídas para `usuario` las alertas visibles indicadas (o todas si no se filtran)."""
    destinatarios = destinatarios_visibles_para_usuario(usuario)
    if not destinatarios:
        return 0

    qs = AlertaSistema.objects.filter(destinatario__in=destinatarios)
    if alerta_ids:
        ids_limpios = [int(aid) for aid in alerta_ids if str(aid).isdigit()]
        if not ids_limpios:
            return 0
        qs = qs.filter(id__in=ids_limpios)

    ya_leidas = set(
        AlertaLeida.objects.filter(usuario=usuario).values_list("alerta_id", flat=True)
    )
    pendientes_ids = list(qs.exclude(id__in=ya_leidas).values_list("id", flat=True))
    if not pendientes_ids:
        return 0

    objetos = [AlertaLeida(alerta_id=aid, usuario=usuario) for aid in pendientes_ids]
    AlertaLeida.objects.bulk_create(objetos, ignore_conflicts=True)
    return len(objetos)
