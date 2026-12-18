# 🎁 Amigo Secreto Robado

Juego en tiempo real de **Amigo Secreto Robado** (también conocido como *Yankee Swap*, *White Elephant* o *amigo invisible robado*). Es una página **100 % estática** pensada para publicarse en **GitHub Pages** y usarse principalmente **desde el celular**. La sala compartida en vivo se guarda en **Firebase Realtime Database** (nube, plan gratuito), así que **no necesitas tener ninguna computadora encendida** para jugar.

---

## ✨ Qué incluye

- Sala en vivo: todos los jugadores ven lo mismo al instante (entrar, reglas, ruleta, turnos, robos, resultados).
- **Ruleta animada** que sortea el orden de turnos; todos la ven girar.
- Cada jugador, en su turno, **abre un regalo sin abrir** o **le roba uno abierto** a otro.
- Reglas automáticas:
  - A quien le roban juega **de inmediato**.
  - **No** puede recuperar en ese mismo turno el regalo que le acaban de quitar.
  - Cada regalo se puede robar **1, 2 o 3 veces** (lo elige el anfitrión; por defecto 2). Al llegar al límite queda **congelado 🔒**.
  - Opcional: **intercambio final** del primero de la ruleta con quien quiera.
- Anfitrión = el jugador más antiguo conectado (★). Si se desconecta, el rol pasa al siguiente.
- Enlace para invitar con código de sala (`?sala=CODIGO`), botón de copiar enlace, y opción de salir/quitar jugadores en la sala de espera.
- Diseño *mobile-first*, sin librerías de UI ni paso de compilación.

---

## 📁 Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `index.html` | Estructura de la página. |
| `styles.css` | Diseño (mobile-first, tema oscuro festivo). |
| `app.js` | Conexión con Firebase, presencia y dibujado de la interfaz. |
| `game.js` | Reglas puras del juego (abrir, robar, bloqueos, congelado, intercambio final). |
| `firebase-config.js` | **Aquí pegas la configuración de tu proyecto de Firebase.** |
| `favicon.svg` | Ícono de la pestaña. |
| `test/game.test.mjs` | Pruebas automáticas de las reglas (`npm test`). |
| `package.json` | Solo para desarrollo local y pruebas (no se necesita para publicar). |

---

## 🚀 Puesta en marcha (una sola vez)

### 1. Crea el proyecto de Firebase (gratis)

1. Entra a <https://console.firebase.google.com> con tu cuenta de Google y crea un proyecto (puedes desactivar Google Analytics).
2. En el menú lateral: **Compilación → Realtime Database → Crear base de datos**.
   - Elige la ubicación que prefieras.
   - Empieza en **modo de prueba** (ojo: ese modo caduca a los 30 días; abajo están las reglas definitivas).
3. Ve a la pestaña **Reglas** de la base de datos, reemplaza todo por esto y pulsa **Publicar**:

   ```json
   {
     "rules": {
       "salas": {
         ".read": true,
         ".write": true
       }
     }
   }
   ```

   Esto deja leer/escribir solo dentro de `/salas` y mantiene cerrado el resto de la base. Es suficiente para un juego entre amigos: cualquiera que tenga el enlace y el código de sala puede entrar y jugar.
4. Ve a **Descripción general del proyecto** (engranaje) → **Agregar app → Web** (`</>`). Ponle un nombre y copia el objeto `firebaseConfig`. Debe incluir `databaseURL`; si no aparece, búscalo en la pestaña **Datos** de Realtime Database (arriba se ve la URL, termina en `firebaseio.com` o `firebasedatabase.app`).

### 2. Configura el juego

Edita `firebase-config.js` y pega tu configuración:

```js
export const firebaseConfig = {
  apiKey: 'AIza...',
  authDomain: 'tu-proyecto.firebaseapp.com',
  databaseURL: 'https://tu-proyecto-default-rtdb.firebaseio.com',
  projectId: 'tu-proyecto',
  storageBucket: 'tu-proyecto.appspot.com',
  messagingSenderId: '1234567890',
  appId: '1:1234567890:web:abc123',
};
```

> La configuración web de Firebase es pública (no es un secreto). Se deja en el repositorio para que **todos tus invitados** entren directo sin configurar nada.

**Alternativa sin tocar archivos:** si publicas sin configurar `firebase-config.js`, la primera vez la página muestra una pantalla para pegar el `firebaseConfig`. Se guarda solo en ese navegador, así que sirve para probar, pero cada invitado tendría que pegarlo. Para el juego real conviene dejarlo en `firebase-config.js` antes de publicar.

### 3. Publica en GitHub Pages

1. Crea un repositorio en GitHub y sube estos archivos a la rama `main` (puedes arrastrarlos desde la web de GitHub: **Add file → Upload files**). No subas `node_modules` ni `test` si no quieres; no hacen falta.
2. En el repositorio: **Settings → Pages**.
   - **Source**: *Deploy from a branch*.
   - **Branch**: `main` y carpeta `/ (root)`.
   - Guarda y espera 1–2 minutos.
3. Tu juego queda en:

   ```
   https://TU-USUARIO.github.io/TU-REPOSITORIO/
   ```

   Los invitados entran a esa dirección y usan el mismo código de sala (por defecto `AMIGOS`, o el que aparezca en el enlace que compartas, por ejemplo `.../?sala=NAVIDAD`).

> Para más de una sala a la vez, solo cambia el código: `.../?sala=OFICINA`, `.../?sala=FAMILIA`, etc. Cada código es una sala independiente.

---

## 🎮 Cómo se juega

1. **Sala de espera:** cada uno entra con su nombre (mínimo 3 jugadores, máximo 20). El anfitrión ★ comparte el enlace.
2. **Regalos físicos:** cada jugador trae un regalo envuelto. Numérenlos del **1 al N** (N = cantidad de jugadores) antes de empezar con las etiquetas imprimibles del botón «🖨️ Imprimir etiquetas 1–N para la mesa».
3. **Reglas:** antes de iniciar, el anfitrión elige el máximo de robos por regalo (1, 2 o 3) y si habrá intercambio final del primero.
4. **Ruleta:** el anfitrión pulsa «Girar la ruleta y empezar». Todos ven la ruleta y el orden de turnos.
5. **Turnos:** en tu turno, toca un regalo **sin abrir** para abrirlo, o un regalo **abierto** para robarlo. Si te roban, te toca de inmediato (y no puedes recuperar ese mismo regalo en ese turno).
   - 📌 En esta versión la página **no sortea** qué regalo físico es cada número: solo administra dueños y robos. El regalo #3 es el que ustedes envolvieron y marcaron con el número 3.
6. **Congelado 🔒:** cuando un regalo alcanza el máximo de robos, ya no se puede robar más.
7. **Fin:** cuando todos tienen regalo termina la partida. Si activaron el intercambio final, quien salió 1º en la ruleta puede cambiar su regalo por el de otro o quedarse con el suyo. Al terminar, el anfitrión ★ tiene dos opciones:
   - **🔁 Jugar otra vez:** vuelve a la sala de espera con las mismas personas y reglas (ahí cada quien puede pulsar «Salir de la sala» o el anfitrión quitarlos con ✕).
   - **🚪 Cerrar sala:** borra la sala para todos y expulsa a todos los jugadores; cada quien tendrá que volver a entrar con el enlace o el código. Úsalo cuando termines una partida y no quieras que nadie quede dentro de la sala. El mismo enlace/código se puede reutilizar después para una partida nueva y limpia.

### Reglas exactas implementadas

- El orden de turnos se sortea al iniciar (orden de la ruleta). Los turnos "normales" siguen ese orden.
- Si alguien roba, la víctima juega inmediatamente después. Cuando la víctima termina su jugada (abriendo o robando), sigue el siguiente turno normal de la ruleta. Las víctimas no consumen turnos extra.
- Un jugador sin regalo siempre tiene al menos un regalo sin abrir disponible (hay tantos regalos como jugadores), así que la partida nunca se traba.
- Bloqueo de recuperación inmediata: solo aplica a la víctima del último robo y solo para ese regalo; desaparece en cuanto esa persona hace su jugada.
- Un regalo abierto se puede robar mientras no esté congelado y no sea tuyo.

---

## 🖨️ Cómo conectar los regalos físicos con la página

La página no puede "ver" la mesa: funciona como el **acta oficial** de los regalos. El puente entre la mesa y la página es el **número pegado en cada regalo**:

1. **Numera los regalos del 1 al N** (N = cantidad de jugadores). En la sala de espera, pulsa **«🖨️ Imprimir etiquetas 1–N para la mesa»**: se abre una hoja con etiquetas grandes (3 por fila, con recuadro punteado para recortar). Recórtalas y pégalas en cada regalo envuelto. Da igual qué haya dentro: el número es su identidad.
2. **Abrir en la página = abrir en la mesa.** Si en la página alguien abre el regalo #3, esa persona toma el paquete físico #3, lo abre y lo deja en su lugar. La página anota «#3 → dueño: Ana».
3. **Robar en la página = entrega física.** Si alguien roba el #3, quien lo tenía físicamente se lo entrega en mano a quien lo robó (la página ya sabe quién era el dueño y a quién dárselo). La víctima juega de inmediato desde su celular.
4. **Congelado 🔒 = ya no se mueve.** Cuando la página marca un regalo como congelado, nadie puede volver a robarlo: quien lo tenga físicamente se lo queda.
5. **Recuento final.** Al terminar (o durante el intercambio final) aparece el panel **«📋 Recuento final»** con la lista `#1 → dueño`, `#2 → dueño`… Úsenlo para revisar la mesa: cada paquete debe estar en manos de su dueño según la lista. Si alguno se entregó mal, corríjanlo antes de abrirlos.

> Consejo: si alguien no puede usar el celular en ese momento, otra persona puede hacer la jugada por él en la página; lo importante es que el paquete físico cambie de manos a la vez.

---

## 🧪 Desarrollo y pruebas

Requisitos: Node.js 20 o superior (solo para probar localmente).

```bash
npm test        # ejecuta las pruebas de las reglas del juego
npm start       # sirve la página en http://localhost:8080 (npx serve)
```

También puedes usar cualquier servidor estático (por ejemplo `python -m http.server 8080`). **No** abras `index.html` con doble clic (`file://`): los módulos ES y Firebase necesitan `http(s)://`.

Para probar con varias personas en una sola computadora, abre una ventana normal y una ventana de incógnito (o distintos navegadores), porque la identidad se guarda en `localStorage`.

---

## ⚠️ Limitaciones y seguridad

- **No hay cuentas ni contraseñas.** La identidad es un identificador aleatorio guardado en el navegador. Alguien con conocimientos técnicos y acceso al enlace podría modificar la base directamente o hacerse pasar por otro; para un juego entre amigos es suficiente.
- **Las reglas de Firebase son abiertas dentro de `/salas`.** No guardes información sensible ahí. Si quieres cerrarlo más, puedes activar Firebase Authentication (anónima) y exigir `auth != null` en las reglas.
- **Concurrencia:** cada jugada se aplica con una transacción atómica sobre la sala; si dos personas tocan a la vez, la segunda se reevalúa con el estado más reciente y, si ya no es su turno, recibe un aviso.
- **Conexiones:** si un jugador se desconecta en su turno, la partida espera a que vuelva (la página reconecta sola). El anfitrión se reasigna automáticamente al jugador conectado más antiguo.
- **El límite de 80 entradas** en el historial y 20 jugadores por sala es intencional para mantener la base liviana.

---

## 🛠️ Solución de problemas

| Problema | Causa probable | Solución |
| --- | --- | --- |
| «PERMISSION_DENIED» | Reglas de Realtime Database no publicadas o modo de prueba vencido. | Publica las reglas del paso 1. |
| «No se pudo cargar Firebase desde internet» | Sin conexión o bloqueador de scripts bloqueando `gstatic.com`. | Revisa internet / desactiva el bloqueador para el sitio. |
| «La configuración de Firebase no es válida» | `firebase-config.js` incompleto o `databaseURL` incorrecta. | Copia de nuevo el objeto desde la consola de Firebase; la URL debe empezar con `https://`. |
| «La partida ya comenzó…» | Alguien intenta entrar con un jugador nuevo cuando ya hay una partida en curso o cuando quedó una partida terminada sin cerrar. | El anfitrión debe pulsar **🔁 Jugar otra vez** (para que entren a la sala de espera) o **🚪 Cerrar sala** (al terminar) para dejar la sala limpia; o usar un código de sala nuevo (`?sala=OTRO`). |
| Terminé una partida de prueba y quedaron todos en la sala | La sala sigue existiendo en la base de datos hasta que alguien la cierra o se van todos. | Al terminar, el anfitrión pulsa **🚪 Cerrar sala**: se borra para todos y cada quien queda fuera. |
| «Ese nombre ya está en uso» | Otro jugador conectado tiene el mismo nombre. | Usa otro nombre (por ejemplo, añade una inicial). |
| Se queda en «Reconectando…» | Sin internet o el proyecto de Firebase tiene el acceso restringido. | Revisa la conexión y las reglas. |

---

## 🧭 Estructura de datos en Firebase

```
salas/
  CODIGO/
    players/{pid}: { name, joinedAt, online }
    lastJoin, logSeq
    state/
      stage: "lobby" | "playing" | "final" | "done"
      config: { maxSteals, finalSwap }
      order: [pid, ...]      // orden de la ruleta
      cur: pid               // a quién le toca
      nextIdx                // próximo turno normal de la ruleta
      blockedGift, blockedPlayer
      gifts/{n}: { o: pid|null, s: robos }
      log: [ { id, t, kind, text } ]
      spinNonce, spinAt
```
