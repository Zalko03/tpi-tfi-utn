"""
Modelos de datos para el módulo de usuarios, roles como plantillas y auditoría.
"""

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.usuarios.constantes import (
    PERMISOS_CATALOGO,
    ROL_CAJERO,
    ROLES_CHOICES,
    ROLES_PLANTILLAS,
)


class PerfilUsuario(models.Model):
    """
    Extensión del modelo User para almacenar el rol plantilla y las personalizaciones
    granulares de permisos por usuario (docs/seguridad.md §1).
    """

    usuario = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="perfil",
        verbose_name="Usuario de autenticación",
    )
    rol = models.CharField(
        max_length=20,
        choices=ROLES_CHOICES,
        default=ROL_CAJERO,
        verbose_name="Rol plantilla",
    )
    permisos = models.JSONField(
        default=dict,
        blank=True,
        verbose_name="Ajustes individuales de permisos (overrides)",
    )
    creado_en = models.DateTimeField(auto_now_add=True, verbose_name="Fecha de creación")
    actualizado_en = models.DateTimeField(auto_now=True, verbose_name="Última actualización")

    class Meta:
        verbose_name = "Perfil de Personal"
        verbose_name_plural = "Perfiles de Personal"

    def __str__(self) -> str:
        return f"{self.usuario.username} ({self.rol})"

    def obtener_permisos_completos(self) -> dict[str, bool]:
        """
        Retorna el diccionario consolidado de permisos:
        1. Precarga la plantilla del rol asignado.
        2. Aplica los ajustes individuales (overrides) registrados para el usuario.
        """
        plantilla = dict(ROLES_PLANTILLAS.get(self.rol, ROLES_PLANTILLAS[ROL_CAJERO]))
        if isinstance(self.permisos, dict):
            plantilla.update(self.permisos)
        return plantilla

    def tiene_permiso(self, clave_permiso: str) -> bool:
        """Verifica si el usuario posee un permiso granular activo."""
        try:
            if not self.usuario.is_active:
                return False
            if self.usuario.is_superuser:
                return True
        except Exception:
            pass
        return self.obtener_permisos_completos().get(clave_permiso, False)

    def obtener_permisos_activos(self) -> list[str]:
        """
        Retorna la lista ordenada de claves de permisos con valor True
        para incluir en el payload del JWT (claim 'permisos').
        """
        try:
            if not self.usuario.is_active:
                return []
            if self.usuario.is_superuser:
                return sorted(PERMISOS_CATALOGO)
        except Exception:
            pass
        completos = self.obtener_permisos_completos()
        return sorted([clave for clave, activo in completos.items() if activo])


class RegistroAuditoria(models.Model):
    """
    Registro inmutable de auditoría para cambios sobre personal, permisos y estados
    de actividad (docs/seguridad.md §4.2).
    """

    ACCIONES = (
        ("ALTA_USUARIO", "Alta de nuevo personal"),
        ("MODIFICACION_USUARIO", "Modificación de datos de perfil"),
        ("CAMBIO_ROL", "Cambio de rol plantilla"),
        ("AJUSTE_PERMISOS", "Ajuste individual de permisos"),
        ("DESACTIVACION", "Desactivación lógica de usuario"),
        ("ACTIVACION", "Reactivación de usuario"),
        ("CAMBIO_CLAVE", "Cambio de la propia contraseña"),
        ("RESTABLECIMIENTO_CLAVE", "Restablecimiento de contraseña ajena"),
        ("PEDIDO_RESTABLECIMIENTO", "Pedido de restablecimiento desde el login"),
    )

    usuario_modificado = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="auditorias_recibidas",
        verbose_name="Usuario afectado",
    )
    modificado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="auditorias_realizadas",
        verbose_name="Operador responsable",
    )
    accion = models.CharField(
        max_length=50,
        choices=ACCIONES,
        verbose_name="Acción de auditoría",
    )
    detalles = models.JSONField(
        default=dict,
        blank=True,
        verbose_name="Detalles de la modificación",
    )
    fecha = models.DateTimeField(
        default=timezone.now,
        verbose_name="Fecha y hora del cambio",
    )

    class Meta:
        verbose_name = "Registro de Auditoría de Personal"
        verbose_name_plural = "Registros de Auditoría de Personal"
        ordering = ["-fecha"]

    def __str__(self) -> str:
        operador = self.modificado_por.username if self.modificado_por else "Sistema"
        return f"[{self.fecha.strftime('%Y-%m-%d %H:%M')}] {self.accion} sobre {self.usuario_modificado.username} por {operador}"


class PedidoRestablecimientoClave(models.Model):
    """
    Pedido hecho desde el login ("¿Olvidaste tu contraseña?"). No hay correo: el pedido
    le aparece a quien puede restablecer la clave (dueño o superadmin), que la fija con
    el restablecimiento normal. Al restablecerla, el pedido queda atendido.
    """

    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="pedidos_clave",
        verbose_name="Usuario que pidió",
    )
    creado_en = models.DateTimeField(default=timezone.now, verbose_name="Fecha del pedido")
    atendido = models.BooleanField(default=False, verbose_name="Atendido")
    atendido_en = models.DateTimeField(null=True, blank=True, verbose_name="Fecha de atención")
    atendido_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="pedidos_clave_atendidos",
        verbose_name="Atendido por",
    )

    class Meta:
        verbose_name = "Pedido de restablecimiento de contraseña"
        verbose_name_plural = "Pedidos de restablecimiento de contraseña"
        ordering = ["-creado_en"]

    def __str__(self) -> str:
        estado = "atendido" if self.atendido else "pendiente"
        return f"{self.usuario.username} ({estado})"


class AlertaSistema(models.Model):
    """
    Bandeja persistente de alertas importantes (stock bajo/agotado, margen bajo y
    pedidos de restablecimiento de contraseña) para consultar al iniciar sesión (2.6).
    """

    TIPOS = (
        ("STOCK_BAJO", "Stock bajo"),
        ("STOCK_AGOTADO", "Stock agotado"),
        ("MARGEN_BAJO", "Margen bajo"),
        ("PEDIDO_CLAVE", "Pedido de restablecimiento de clave"),
    )
    NIVELES = (
        ("info", "Info"),
        ("advertencia", "Advertencia"),
        ("peligro", "Peligro"),
    )
    DESTINATARIOS = (
        ("STOCK", "Dueño y Encargado"),
        ("COSTOS", "Permiso recetas.ver_costos"),
        ("PERSONAL", "Dueño y Superadmin"),
    )

    tipo = models.CharField(max_length=24, choices=TIPOS, verbose_name="Tipo de alerta")
    nivel = models.CharField(
        max_length=16, choices=NIVELES, default="advertencia", verbose_name="Nivel visual"
    )
    destinatario = models.CharField(
        max_length=16, choices=DESTINATARIOS, default="STOCK", verbose_name="Audiencia"
    )
    titulo = models.CharField(max_length=180, verbose_name="Título")
    detalle = models.CharField(max_length=300, blank=True, default="", verbose_name="Detalle")
    referencia_tipo = models.CharField(
        max_length=40, blank=True, default="", verbose_name="Tipo de entidad"
    )
    referencia_id = models.PositiveIntegerField(
        null=True, blank=True, verbose_name="ID de referencia"
    )
    datos = models.JSONField(default=dict, blank=True, verbose_name="Metadatos del evento")
    creada_en = models.DateTimeField(auto_now_add=True, verbose_name="Fecha de creación")

    class Meta:
        verbose_name = "Alerta del sistema"
        verbose_name_plural = "Alertas del sistema"
        ordering = ["-creada_en", "-id"]
        indexes = [
            models.Index(fields=["destinatario", "-creada_en"], name="idx_alerta_dest_fecha"),
        ]

    def __str__(self) -> str:
        return f"[{self.tipo}] {self.titulo}"


class AlertaLeida(models.Model):
    """Registro por usuario de alertas del sistema ya marcadas como vistas."""

    alerta = models.ForeignKey(
        AlertaSistema,
        on_delete=models.CASCADE,
        related_name="lecturas",
        verbose_name="Alerta",
    )
    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="alertas_leidas",
        verbose_name="Usuario",
    )
    leida_en = models.DateTimeField(auto_now_add=True, verbose_name="Fecha de lectura")

    class Meta:
        verbose_name = "Lectura de alerta"
        verbose_name_plural = "Lecturas de alertas"
        constraints = [
            models.UniqueConstraint(
                fields=["alerta", "usuario"],
                name="uq_alerta_leida_usuario",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.usuario.username} leyó alerta #{self.alerta_id}"
