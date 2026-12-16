# Planificador de visitas

[![CI](https://github.com/GriffithFan/planificador-de-visitas/actions/workflows/ci.yml/badge.svg)](https://github.com/GriffithFan/planificador-de-visitas/actions/workflows/ci.yml)

Reparte trabajos de campo entre personas y días hábiles respetando las reglas de la
operación, y después **revisa su propio resultado** contra doce invariantes.

```bash
npm install
npm run demo
```

## El problema

Armar un cronograma parece poner fechas en una planilla. No lo es. Lo difícil no es la
fecha: son las reglas que la fecha tiene que respetar, que vienen de la operación y se
contradicen entre sí.

Una ventana de un mes, treinta lugares para visitar, dos personas. Y entonces:

- **Un trabajo grande no dura lo mismo que uno chico.** La duración sale de una escala por
  tramos, porque la operación razona con tramos ("hasta diez es chico"), no con fórmulas.
- **Dos trabajos chicos pueden compartir el día**, uno a la mañana y otro a la tarde. Uno
  grande, no: si igual entra otro, la escala no estaba diciendo nada.
- **El que va solo se queda la jornada entera.** Cortar a las 12 cuando no hay nada más
  que hacer esa tarde sólo le achica el margen a quien está en el lugar.
- **Una permanencia de dos días que arranca un viernes termina el lunes.** En el papel son
  dos días hábiles; en la realidad son cuatro de hotel y de viáticos.
- **Lo que se junta en un día tiene que estar cerca de verdad.** La zona es una división
  administrativa: dos sitios del mismo departamento pueden estar a 90 km.
- **Si algo no entra, hay que decirlo.** Un plan que se declara completo nadie lo revisa.

Cada regla por separado es obvia. Juntas no: mover un trabajo para que no cruce el fin de
semana corre a todos los que venían atrás, y eso puede dejar un día suelto que ya no sirve
para nada largo.

## Lo que hace distinto

**El plan se valida contra reglas escritas aparte del algoritmo que lo arma.**

[`src/validar/invariantes.ts`](src/validar/invariantes.ts) no sabe nada del motor: recibe
el pedido y el plan y los compara. Esa ignorancia es el punto. Un chequeo escrito dentro
del algoritmo comprueba que el algoritmo hizo lo que el algoritmo cree que hace, que es
casi siempre cierto y casi nunca útil.

No es una idea de manual: mientras escribía esto, las invariantes encontraron dos errores
en mi propio motor. Uno descartaba un tipo de trabajo entero y dejaba la agenda de esa
persona vacía de punta a punta, treinta días sin una sola visita. Los dos pasaban todos los
demás tests.

Las doce invariantes, cada una con el problema real que evita:

| Invariante | Qué evita |
|---|---|
| Cada sitio aparece una sola vez | Visitarlo y cobrarlo dos veces, o no visitarlo nunca |
| Nada empieza ni termina en día no laborable | Una visita agendada un sábado |
| Ninguna permanencia cruza un día no laborable | Dos días de trabajo que son cuatro de hotel |
| La permanencia dice los días que ocupa | Facturar una cosa y prometer otra |
| Todo cae dentro de la ventana | Trabajo sin cronograma aprobado |
| Nadie tiene más de dos trabajos en un día | Un tercero que no tiene dónde entrar |
| El que ocupa la jornada no comparte el día | Que la escala no esté diciendo nada |
| Los turnos se corresponden con el día | Una tarde muerta, o dos trabajos a la misma hora |
| La duración respeta la escala | Romper el acuerdo con el cliente |
| Los que comparten día son de la misma zona | Cruzar la provincia en el horario del almuerzo |
| Cada trabajo lo hace alguien que lo hace | Un plan que no se puede ejecutar |
| No se descarta nada que todavía entraba | Declararse lleno con lugar disponible |

La demostración valida su propia salida y devuelve un código de error si algo falla, así
que `npm run demo` sirve de prueba de humo.

## Cómo está armado

El motor no es un solver. Es un reparto en cinco pasos, y cada uno decide algo que el
siguiente ya da por hecho:

1. **Cuánto dura cada trabajo** → la escala por tramos
2. **Cuántos días tienen que llevar dos** → aritmética: los días no alcanzan, la diferencia
   se cubre doblando
3. **Qué dos trabajos van juntos** → el par más cercano dentro de la zona
4. **En qué día cae cada bloque** → *first fit* sobre los días hábiles, saltando las
   posiciones donde una permanencia cruzaría el fin de semana
5. **Qué hacer con lo que sobró** → un segundo intento contra los huecos que quedaron

### Por qué no un solver de restricciones

Daría el óptimo, pero el óptimo de qué. Acá no hay una función de costo que la operación
pueda escribir: hay una lista de cosas que no pueden pasar y un orden de lectura que el
plan tiene que respetar para que alguien lo pueda seguir en una planilla. Un reparto en
pasos se explica frente a quien lo va a ejecutar; un óptimo de 0,3 km menos, no.

El paso 5 existe por la misma razón: el paso 2 calcula la capacidad con una división, y la
división no sabe de fines de semana. Antes de declarar que algo no entra, se mira el
calendario de verdad.

### Decisiones que podrían haber sido otras

- **El emparejamiento es voraz, no óptimo.** Lo correcto sería un emparejamiento de peso
  mínimo (Blossom); con decenas de sitios por zona la diferencia son unos pocos kilómetros.
  Hay un test que documenta un caso donde el voraz pierde, para que quede claro que es una
  decisión y no un descuido.
- **Las fechas son días del calendario, no instantes.** Toda la aritmética usa UTC: con
  fechas locales, un plan generado a las 22h en Buenos Aires arranca un día antes que el
  mismo plan generado en Madrid.
- **Las distancias se comparan con una tolerancia de un metro.** Dos pares que en el papel
  están a la misma distancia salen a `11.119492664455873` y `11.119492664456201`; sin
  tolerancia, cuál gana depende del último bit y el plan cambia al reordenar la entrada.
- **La escala se valida al cargarla.** Una escala con un hueco produce planes que parecen
  correctos hasta que aparece el sitio que cae justo en el hueco.

## De dónde sale

De operar cronogramas de visitas técnicas de verdad, donde estas reglas me costaron
errores concretos: un trabajo de dos días que arrancaba un viernes, una tarde entera libre
porque un turno estaba mal copiado de otra región, un plan que se declaraba completo con
veinte mañanas sin usar.

Los datos de este repo son **sintéticos** y se generan con un azar sembrado
([`src/datos/ejemplo.ts`](src/datos/ejemplo.ts)): el ejemplo da siempre el mismo plan y por
eso sirve de caso de prueba. No hay ningún dato real acá.

## Uso

```ts
import { planificar, validar, reporte } from "planificador-de-visitas";

const plan = planificar({
  sitios,           // id, zona, equipos, lat, lon, tipo
  tecnicos,         // quién hace qué tipo de trabajo
  ventana,          // desde, hasta, feriados
  escalas,          // una por tipo: tramos de tamaño → días y si comparte el día
});

const problemas = validar(pedido, plan);
if (problemas.length > 0) console.error(reporte(problemas));
```

El plan devuelve las visitas y, aparte, los sitios que **no** entraron con el motivo.

```bash
npm run demo              # 30 sitios, semilla por defecto
npm run demo -- 60 3      # 60 sitios, semilla 3
npm test                  # 61 tests
npm run type-check
npm run lint
```

## Licencia

MIT.
