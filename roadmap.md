# Ichiban Meseros — Roadmap

- [x] Backend (Lovable Cloud): mesas, dispositivos, focos, llamadas, eventos, configuración, perfiles, roles
- [x] Máquina de estados de llamadas + idempotencia + timestamps de servidor
- [x] Pantalla de llamadas en tiempo real (TV / táctil, cuadrícula adaptable)
- [x] Modo demostración con botones 3/4 simulados por mesa
- [x] Configuración editable en UI (incluye PIN, zona horaria, inicio de cena)
- [x] Historial y estadísticas (filtros fecha/turno/mesero/mesa, métricas por mesero)
- [x] Autenticación y administradores
- [x] Control de iluminación (luz compartida + rojo local 3 s)
- [x] Bilingüe EN/ES, inglés por defecto, cambio en caliente sin reiniciar cronómetros
- [x] Pantallas independientes emparejadas (código temporal, sesión de dispositivo, latido, gestión desde admin)
- [x] Registro de meseros y asignaciones diarias por fecha/turno con historial
- [x] Menú de administración en barra lateral izquierda, colapsable a iconos y se oculta automáticamente al navegar
- [x] Endpoint firmado para el gateway (`/api/public/tuya-events`), inactivo hasta configurar el secreto

En progreso:
- [x] /tablet: conexión y efectos con al menos un foco confirmado, aviso parcial ES/EN, pruebas automáticas y navegador con respuestas simuladas; restauración estricta, sin publicar.
- [x] /tablet: FINALIZAR MESA / END TABLE conserva mesa y vuelve a ENCENDER GRILL; Desvincular mesa solo en Configuración. Navegador ES/EN y 123 pruebas aprobadas; sin publicar.
- [x] Descarga de sonido en el menú: estados claros y control remoto comprobados con MP3 real y avisos simulados, sin publicar.
- [x] Revisar integración de llamadas; mesa 200 configurada 1/2 y otras mesas conservadas 3/4.
- [x] Probar llamadas reales controladas de 200 y 500: pantalla pendiente/atendida, historial, duplicados y envío independiente a ambos SERVER; 26 pruebas automáticas aprobadas.
- [ ] Confirmar encendido físico de ambos SERVER: Tuya rechaza las órdenes con 2001 device is offline; requiere reconectar los dispositivos/gateway y nueva pulsación física.
- [x] Integración Tuya Message Service: recepción física confirmada en producción; puente Railway con 23 pruebas aprobadas. Sin publicar cambios de código.

Hecho:
- [x] Botones físicos configurables por mesa (llamar/atender entre 1-4) en Configuración, con validación y resolución del mapeo en el servidor

- [x] Botones físicos configurables por mesa (llamar/atender entre 1-4) en Configuración, con validación y resolución del mapeo en el servidor
- [x] Botonera móvil admin (/remote): botones Llamar/Atendida por mesa real, diseño v2 alto contraste; sync luz Server; EN/ES; no publicar

- [x] Piloto «Música por función» en vista previa (sin aplicar a la base, sin publicar)
- [x] Música por función v2 en vista previa: biblioteca de canciones y varias reglas (botones 1-4, uno/dos toques)
- [x] Activar piloto: migraciones v1+v2 aplicadas y bucket privado show-music creado con acceso solo admin
- [ ] Probar con botón y parlante reales en Ichiban: medir del toque al sonido
- [ ] Prueba física: botón de cocinero dos toques → parlante Bluetooth, medir toque→audio
- [x] Atender con toque directo desde tarjetas rojas: acceso seguro, historial y reconciliación SERVER; 65 pruebas aprobadas y toque/clic/Enter comprobados con avisos simulados; sin publicar.
- [x] Tablet de mesa (/tablet): grill, panel 3x2, SHOW/FUEGO con luces y audio local, llamada, reset, mesa y colores guardados; 26 pruebas nuevas y recorrido en navegador con avisos simulados; sin publicar.
- [x] /tablet v2: mesa exclusiva por tablet, color de seguridad por mesa, guardar/restaurar estado original, Deseleccionar mesa, texto y posición de botones; tabla aplicada a la base; sin publicar.
- [ ] Probar /tablet en una tablet real vinculada: leer y restaurar el estado real de los focos, color de seguridad, escena, fuego y audio.
- [ ] Dueño: confirmar si los botones físicos deben seguir creando música en la TV (reglas de «Música por función») ahora que la tablet reproduce la suya.
