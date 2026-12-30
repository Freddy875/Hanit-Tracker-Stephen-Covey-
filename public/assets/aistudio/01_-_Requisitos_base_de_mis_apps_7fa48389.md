# Requisitos base de mis apps

Características que cumplen todas mis aplicaciones. La ficha ya está llena para Mis hábitos.

## Ficha de esta app (lo único que cambia)

- Nombre de la app: Mis hábitos
- Qué hace, en una frase: registra los hábitos de cada día: tocas uno, ves un ejemplo y cuentas lo que hiciste
- Qué registra el usuario: hábitos y una nota de lo que hizo
- Colores y estilo: morado con dorado (ver "03 - Paleta de colores y estilo.md")
- Precio de Premium por 30 días, en pesos mexicanos: 89
- Concepto sugerido del pago: Mis hábitos
- Tokens del plan Gratis: 10 al día y 40 a la semana
- Tokens del plan Premium: 40 al día y 200 a la semana
- Usuario del bot de Telegram (uno distinto por app): crear uno nuevo en BotFather
- Exporta a: Microsoft To Do

## 1. Cuenta e inicio de sesión

- Iniciar sesión con Google, o crear cuenta con correo y contraseña.
- Contraseña de mínimo 8 caracteres, con opción de mostrarla y de recuperarla.
- Si el correo ya está registrado, la app lo dice y ofrece iniciar sesión.
- Foto de Google en miniatura, siempre visible. Si no hay foto, la inicial del nombre. Al tocarla: nombre, correo, plan, Mi cuenta y Cerrar sesión.
- Cada usuario solo ve sus propios datos.

## 2. Chat en la app

- Inicia siempre como burbuja. Solo se abre si el usuario la toca.
- La burbuja y la ventana se mueven a cualquier parte de la página, sin salirse de ella.
- Se puede escribir, dictar, subir audio o subir una imagen. De la imagen se extrae el texto y no se guarda.
- Respuestas cortas: una frase, máximo 15 palabras. Dos solo si el usuario pide una explicación.
- Botones en cada respuesta: Me gusta, No me gusta, Escuchar, Volver a escribir, Copiar y Deshacer.
- Me gusta y No me gusta preguntan por qué. El motivo es opcional y no cuesta tokens.

## 3. Telegram

- Se conecta una sola vez y la conexión es permanente. No se pierde al cerrar sesión, al reiniciar el servidor ni al publicar una versión nueva. Solo termina si el usuario presiona "Desconectar Telegram".
- La app y Telegram comparten datos, plan y tokens. Lo que se hace en un lado se ve de inmediato en el otro.
- Recibe texto, notas de voz, archivos de audio e imágenes.
- Más emojis que texto, siempre fáciles de entender.
- Botones principales solo con emoji, en una fila: 👍 👎 🔊 🔄 📋 ↩️
- Significado: me gusta, no me gusta, escuchar, volver a escribir, copiar y deshacer. Se explican al conectar y en /ayuda.
- 🔊 responde con una nota de voz.
- El webhook usa la dirección publicada de la app, valida su token secreto y no procesa dos veces el mismo mensaje.

## 4. Tokens

- Escribir: 1. Dictar, audio o imagen: 2. Volver a escribir: 1. Escuchar: gratis en la app y 1 en Telegram.
- Copiar, deshacer, calificar, exportar y enviar el comprobante no cuestan.
- El límite diario se recarga cada 24 horas y el semanal cada 7 días.
- Cada respuesta termina con lo que se usó, el plan y lo que queda. Ejemplo en Telegram: "🎙️ 2 tokens · ⭐ Premium · quedan 35 de 40 hoy".
- El servidor calcula y cobra los tokens. Si la IA falla, no se cobra.
- Sin tokens, el usuario todavía puede ver, editar, completar y eliminar.

## 5. Premium y pago por transferencia

- Mismo proceso y mismos datos bancarios en todas las apps. Solo cambian el monto y el concepto.
- No hay cobro automático ni pasarela externa.
- En la app y en Telegram se muestra: monto, banco, CLABE, nombre del titular y concepto sugerido, con opción de copiar.
- El usuario hace la transferencia y envía la captura de su comprobante. No cuesta tokens.
- Estados: En revisión, Aprobado o Rechazado con motivo. Se avisa en la app y en Telegram.
- El administrador ve una alerta roja con los pagos pendientes, y aprueba o rechaza.
- Al aprobar se activa Premium por 30 días. Nunca se activa solo.
- La captura se borra después de la decisión; el registro del pago se conserva.
- Los datos bancarios se guardan en Secrets, nunca en el código ni en este documento.

## 6. Administrador

- Es la cuenta cuyo correo verificado coincide con ADMIN_EMAIL, comprobado en el servidor.
- Tiene Premium permanente.
- Ve los pagos pendientes y los motivos de Me gusta y No me gusta.

## 7. Diseño

- Sencillo, con pocos elementos y fácil de usar en celular.
- Letra normal y legible.
- Barra lateral con las secciones; en celular se abre con un botón de menú.
- Botones de al menos 44 px y buen contraste.
- En la app, iconos de línea, salvo los botones de respuesta del chat, que son emojis. En Telegram, emojis.

## 8. Seguridad

- Las llamadas a la IA, Telegram y otros servicios se hacen desde el servidor.
- El usuario no puede cambiar desde el navegador su plan, sus tokens ni el estado de su pago.
- Claves y datos bancarios en Secrets. No se suben a GitHub ni se comparten en capturas.

## 9. Secrets que necesita cada app

- GEMINI_API_KEY
- TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_NAME y TELEGRAM_WEBHOOK_SECRET
- ADMIN_EMAIL
- APP_URL (la dirección publicada)
- Datos de pago: banco, CLABE y titular
- Solo si exporta a Microsoft To Do: MS_CLIENT_ID, MS_CLIENT_SECRET y TOKEN_ENCRYPTION_KEY

## 10. Regla para hacer cambios

- Antes de cambiar algo, revisa lo que ya existe y consérvalo.
- Cambia solo lo que se pide. Si algo choca con lo que ya funciona, pregunta antes.
- Al terminar, comprueba que lo anterior siga funcionando.
