# Clima de las aulas · IES Juan Antonio Castro

Aplicación web instalable (PWA) que muestra la temperatura y la humedad de las aulas del IES Juan Antonio Castro.

Cada aula tiene una estación con un ESP32 y un sensor DHT22 que envía una lectura cada 15 minutos a Supabase. La app solo lee datos públicos de las funciones de Supabase: **no contiene ninguna clave**.

## Funciones

- **Aulas**: lista con la última lectura y el estado de cada aula (al día, retraso, sin señal), agrupada por planta, con búsqueda, orden y avisos (sin señal, frío, calor, aire seco, humedad alta).
- **Detalle**: gráficas de temperatura y humedad de 6 h a 1 mes, con tabla de datos.
- **Comparar**: hasta 6 aulas en la misma gráfica, o mapa de calor de todas las aulas por horas.
- **Informes**: Excel mensual (resumen y una hoja por aula) o CSV.

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html`, `estilo.css`, `app.js` | Interfaz |
| `datos.js` | Conexión con Supabase (`dynamic-processor` y `exportar`) |
| `sw.js` | Funcionamiento sin conexión e instalación |
| `excel.js` | ExcelJS (licencia MIT, ver `LICENSE-ExcelJS.txt`); solo se carga al generar un informe |
| `iconos/` | Iconos de la app |

## Dar de alta la planta de un aula nueva

En Supabase → SQL Editor:

```sql
update public.dispositivos set zona = 'Edificio ELE · Planta superior' where aula = '15-E';
```

Las aulas sin zona aparecen en el grupo «Otras aulas».

## Lecturas rechazadas

El servidor no guarda temperaturas fuera de −10…50 °C ni humedades fuera de 0…100 %: casi siempre son fallos del sensor o del cableado. Quedan apuntadas en la tabla `lecturas_rechazadas`. Para verlas, en Supabase → SQL Editor:

```sql
select aula, temperatura, humedad, motivo, fecha at time zone 'Europe/Madrid' as hora
from public.lecturas_rechazadas order by fecha desc limit 50;
```

Si un aula acumula rechazos, revisa su sensor DHT22 y sus cables.

## Publicar una versión nueva

1. Cambia el número de versión en `app.js` (`VERSION`), en `sw.js` (`VERSION` y los `?v=`) y en los `?v=` de `index.html`.
2. Sube los cambios a la rama `main`. GitHub Pages publica en uno o dos minutos.
