"use client"

import { ScrollArea } from "@/components/ui/scroll-area"

// ============================================
// LEGAL CONTENT — Terms & Conditions
// ============================================
export function TermsContent() {
  return (
    <div className="space-y-4 text-sm text-muted-foreground">
      <p><strong>Última actualización:</strong> Septiembre 2026</p>

      <h3 className="font-semibold text-foreground">1. Aceptación de los términos</h3>
      <p>
        Al registrarte y usar DeliGO, aceptás estos Términos y Condiciones. Si no estás de acuerdo,
        no debés usar la plataforma.
      </p>

      <h3 className="font-semibold text-foreground">2. Descripción del servicio</h3>
      <p>
        DeliGO es una plataforma que conecta clientes con negocios locales para realizar pedidos de
        comida, productos y servicios de delivery o retiro en local. DeliGO actúa como intermediario
        y no es responsable de la calidad de los productos vendidos por los negocios asociados.
      </p>

      <h3 className="font-semibold text-foreground">3. Registro de cuenta</h3>
      <p>
        Para usar DeliGO necesitás crear una cuenta con datos veraces. Sos responsable de mantener
        la confidencialidad de tu contraseña y de todas las actividades realizadas con tu cuenta.
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Debés ser mayor de 13 años para registrarte.</li>
        <li>No podés crear múltiples cuentas.</li>
        <li>Debés proporcionar datos reales y actualizados.</li>
      </ul>

      <h3 className="font-semibold text-foreground">4. Realización de pedidos</h3>
      <p>
        Al realizar un pedido, estás celebrando un contrato directamente con el negocio. DeliGO
        procesa el pago de la tarifa de servicio pero no es parte del contrato de compraventa.
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Los precios y disponibilidad son establecidos por cada negocio.</li>
        <li>Los tiempos de entrega son estimados y pueden variar.</li>
        <li>Podés cancelar un pedido dentro de los primeros minutos antes de que el negocio lo confirme.</li>
        <li>La tarifa de servicio vigente se aplica a cada pedido para mantener la plataforma.</li>
      </ul>

      <h3 className="font-semibold text-foreground">5. Pedidos de Mesa / Salón</h3>
      <p>
        DeliGO puede ofrecer a los negocios asociados una funcionalidad de gestión de pedidos de
        mesa/salón. Esta funcionalidad puede estar disponible en modalidad gratuita, promocional, de
        prueba o paga, según lo determine DeliGO en cada momento.
      </p>
      <p>
        En el futuro, DeliGO podrá aplicar una tarifa basada en el uso de esta funcionalidad (por
        ejemplo, según la cantidad de pedidos de mesa procesados), pudiendo existir tramos progresivos
        y/o un tope máximo por período. Si se activara una tarifa, su estructura vigente será
        informada al negocio de forma clara antes de aplicarse, incluyendo el valor, la forma de
        cálculo, los tramos y/o tope si correspondieran, y el período de facturación. Cualquier
        modificación posterior a esa estructura se comunicará conforme a lo previsto en la sección
        &quot;Modificaciones&quot; de estos Términos, antes de su entrada en vigencia.
      </p>
      <p>
        DeliGO no aplicará cargos retroactivos por el uso de una funcionalidad que, al momento de
        utilizarse, haya sido ofrecida como gratuita o sin cargo.
      </p>

      <h3 className="font-semibold text-foreground">6. Programa Negocios Fundadores</h3>
      <p>
        DeliGO podrá otorgar a una cantidad limitada de los primeros negocios elegibles que se
        adhieran a la plataforma la condición de &quot;Negocio Fundador&quot;. La cantidad de
        negocios que podrán acceder a esta condición todavía no está definida y será comunicada
        oportunamente.
      </p>
      <p>
        Un Negocio Fundador recibe una bonificación permanente del 100% sobre los cargos propios de
        DeliGO aplicables al establecimiento beneficiado, mientras mantenga válidamente esa condición.
        Esto incluye servicios propios de DeliGO presentes o futuros, conforme a las condiciones
        aplicables en cada caso. Esta bonificación no comprende automáticamente impuestos,
        retenciones, comisiones de medios de pago ni cargos cobrados directamente por proveedores
        externos.
      </p>
      <p>
        La condición de Negocio Fundador corresponde específicamente al establecimiento beneficiado y
        no se extiende automáticamente a otras sucursales o negocios que pueda operar el mismo
        titular. No puede venderse ni transferirse de forma independiente al negocio. DeliGO podrá
        verificar la continuidad e identidad del establecimiento para prevenir un uso fraudulento de
        esta condición.
      </p>
      <p>
        El negocio beneficiado podrá elegir libremente si desea mostrar públicamente su condición de
        Negocio Fundador. No mostrar ningún distintivo no afecta de ninguna manera la bonificación
        económica. El distintivo, cuando se muestra, es un reconocimiento de adhesión temprana y no
        implica publicidad paga, prioridad de posicionamiento ni una recomendación de calidad por
        parte de DeliGO.
      </p>

      <h3 className="font-semibold text-foreground">7. Métodos de pago</h3>
      <p>
        Los pagos se realizan directamente al negocio mediante los métodos que este acepte (efectivo
        o transferencia bancaria). DeliGO no gestiona pagos ni realiza cobros en nombre del negocio.
      </p>

      <h3 className="font-semibold text-foreground">8. Reseñas y opiniones</h3>
      <p>
        Podés dejar reseñas sobre los negocios después de cada pedido. Las reseñas deben ser honestas
        y respetuosas. DeliGO se reserva el derecho de eliminar reseñas que contengan:
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Contenido ofensivo, discriminatorio o difamatorio.</li>
        <li>Información personal de terceros.</li>
        <li>Spam o contenido publicitario.</li>
        <li>Contenido falso o engañoso.</li>
      </ul>

      <h3 className="font-semibold text-foreground">9. Conducta del usuario</h3>
      <p>No está permitido:</p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Usar la plataforma para fines ilícitos.</li>
        <li>Hacer pedidos falsos o con intención de no pagar.</li>
        <li>Acosar o amenazar a otros usuarios, negocios o repartidores.</li>
        <li>Manipular el sistema de reseñas o calificaciones.</li>
        <li>Intentar acceder a cuentas ajenas.</li>
      </ul>

      <h3 className="font-semibold text-foreground">10. Propiedad intelectual</h3>
      <p>
        El diseño, el nombre, el logo y el contenido de DeliGO pertenecen a su titular. Los logos y
        nombres de los negocios son propiedad de sus respectivos dueños.
      </p>

      <h3 className="font-semibold text-foreground">11. Limitación de responsabilidad</h3>
      <p>
        DeliGO no se hace responsable por:
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li>La calidad, cantidad o estado de los productos vendidos por los negocios.</li>
        <li>Retrasos en la entrega causados por el negocio o el repartidor.</li>
        <li>Disponibilidad interrumpida del servicio por causas técnicas.</li>
        <li>Pérdidas indirectas derivadas del uso de la plataforma.</li>
      </ul>

      <h3 className="font-semibold text-foreground">12. Suspensión de cuenta</h3>
      <p>
        DeliGO puede suspender o cancelar tu cuenta si incumplís estos términos, sin perjuicio de
        otras acciones legales que correspondan.
      </p>

      <h3 className="font-semibold text-foreground">13. Modificaciones</h3>
      <p>
        Nos reservamos el derecho de modificar estos términos. Te notificaremos con al menos 15 días
        de anticipación antes de que entren en vigencia cambios significativos.
      </p>

      <h3 className="font-semibold text-foreground">14. Ley aplicable</h3>
      <p>
        Estos términos se rigen por las leyes de la República Argentina. Cualquier disputa será
        resuelta por los tribunales competentes de Argentina.
      </p>
    </div>
  )
}

// ============================================
// LEGAL CONTENT — Privacy Policy
// ============================================
export function PrivacyContent() {
  return (
    <div className="space-y-4 text-sm text-muted-foreground">
      <p><strong>Última actualización:</strong> Diciembre 2026</p>

      <h3 className="font-semibold text-foreground">1. Responsable del tratamiento</h3>
      <p>
        {/* LEGAL-PAGINAS-PUBLICAS — PENDIENTE antes de publicar: identificación formal del responsable (art. 6 b de la
            Ley 25.326: identidad y domicilio del titular). No se inventan; ver LEGAL_PAGINAS_PUBLICAS.md §7.2. */}
        DeliGO es una plataforma que opera en la República Argentina. Para consultas sobre tus datos
        personales o para ejercer tus derechos, escribinos a contacto@deligo.ar.
      </p>

      <h3 className="font-semibold text-foreground">2. Datos que recopilamos</h3>
      <p>Recopilamos los siguientes datos personales:</p>
      <ul className="list-disc pl-4 space-y-1">
        <li><strong>Datos de registro:</strong> Nombre, email, teléfono y contraseña. La contraseña nunca se guarda en texto plano: se guarda sólo su hash (ver &quot;Seguridad de los datos&quot;).</li>
        <li><strong>Datos de ubicación:</strong> Direcciones de entrega guardadas y coordenadas GPS cuando usás la función &quot;Mi ubicación&quot;.</li>
        <li><strong>Datos de pedidos:</strong> Historial de pedidos, productos solicitados, montos, métodos de pago.</li>
        <li><strong>Datos de reseñas:</strong> Calificaciones y comentarios sobre negocios.</li>
        <li><strong>Datos de dispositivo:</strong> Información del navegador, sistema operativo, preferencias de notificaciones push y un identificador aleatorio que generamos para cada navegador (ver la Política de Cookies). Ese identificador no revela tu nombre ni el hardware de tu dispositivo, pero es un dato seudónimo: cuando iniciás sesión o hacés un pedido lo asociamos a tu cuenta, y desde ese momento es un dato personal tuyo. Lo usamos para seguridad y prevención de abusos (por ejemplo, para aplicar el bloqueo de un cliente que un negocio denunció).</li>
        <li><strong>Datos de autenticación Google:</strong> Si elegís ingresar con Google, recibimos tu nombre, tu email, la confirmación de que Google verificó ese email y el identificador de tu cuenta de Google. Guardamos el nombre, el email y ese identificador, que usamos sólo para crear tu cuenta y reconocerla cuando volvés a ingresar con Google. No recibimos tu contraseña de Google, no guardamos tu foto de perfil y no accedemos a otros datos de tu cuenta de Google (contactos, correos, archivos, etc.). El identificador de Google no se comunica a los negocios ni se usa para fines distintos de la autenticación; como el resto de los datos de tu cuenta, se guarda en la base de datos que aloja nuestro proveedor de infraestructura (ver &quot;Compartir datos con terceros&quot;). Se elimina junto con tu cuenta, y podés quitarle a DeliGO el acceso a tu cuenta de Google desde la configuración de seguridad de Google.</li>
        <li><strong>Datos operativos y de uso:</strong> Información sobre el uso de la plataforma, incluyendo pedidos procesados (fecha, estado, modalidad —por ejemplo retiro, domicilio o mesa/salón cuando el negocio ofrece esa función—, montos totales), funciones utilizadas del panel y frecuencia de uso.</li>
      </ul>

      <h3 className="font-semibold text-foreground">3. Finalidad del tratamiento</h3>
      <p>Usamos tus datos para:</p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Prestar el servicio de pedidos y delivery.</li>
        <li>Comunicarte el estado de tus pedidos.</li>
        <li>Mejorar la experiencia de usuario y personalizar contenido.</li>
        <li>Enviarte notificaciones sobre tus pedidos y avisos de tu cuenta (por ejemplo, verificación de email o recuperación de contraseña).</li>
        <li>Cumplir con obligaciones legales y reglamentarias.</li>
        <li>Prevenir fraudes y garantizar la seguridad de la plataforma.</li>
        <li>Generar estadísticas de uso y operación de la plataforma.</li>
        <li>Medir costos operativos y planificar la capacidad del servicio.</li>
        <li>Evaluar, diseñar y revisar la estructura de tarifas y planes comerciales futuros en base a datos reales de uso (ver sección siguiente).</li>
      </ul>

      <h3 className="font-semibold text-foreground">4. Análisis de uso, estadísticas y tarifas futuras</h3>
      <p>
        Además de lo indicado en el punto anterior, DeliGO puede analizar datos operativos y de uso de
        la plataforma (por ejemplo, cantidad de pedidos procesados, modalidad de pedido, frecuencia de
        uso, funciones utilizadas) con el fin de: generar estadísticas agregadas de utilización; medir
        costos operativos asociados a prestar el servicio; evaluar la sostenibilidad económica de
        funcionalidades específicas (por ejemplo, pedidos de mesa/salón); y diseñar, simular o revisar
        en el futuro la estructura de tarifas y planes comerciales de DeliGO.
      </p>
      <p>
        DeliGO recopila y analiza únicamente los datos operativos necesarios y pertinentes para estas
        finalidades. Este análisis no implica necesariamente identificar operaciones de un negocio o
        cliente en particular frente a terceros: cuando sea posible, DeliGO prioriza el uso de
        estadísticas agregadas o anonimizadas para estos fines.
      </p>
      <p>
        Analizar estos datos no genera automáticamente un cargo o cobro: los cargos aplicables, si
        existieran, se rigen siempre por la tarifa vigente informada previamente conforme a los
        Términos y Condiciones.
      </p>
      <p>
        Si un negocio participa del Programa Negocios Fundadores (ver Términos y Condiciones) y elige
        voluntariamente mostrar públicamente esa condición, DeliGO exhibirá el reconocimiento
        &quot;Negocio Fundador&quot; como parte de la información comercial de su perfil público. Si el
        negocio elige no mostrarlo, esa condición no se exhibe públicamente. En ningún caso se hace
        pública la información económica asociada (por ejemplo, el porcentaje de bonificación o los
        cargos que el negocio no paga).
      </p>

      <h3 className="font-semibold text-foreground">5. Base legal</h3>
      <p>
        Tratamos tus datos con tu consentimiento, que prestás al registrarte aceptando esta política
        (Ley 25.326, art. 5). Los datos necesarios para prestar el servicio que pediste (por ejemplo,
        procesar y entregar un pedido) se tratan además porque derivan de esa relación contractual y son
        necesarios para cumplirla (art. 5, inc. 2, apartado d). Si no nos das los datos obligatorios del
        registro o de un pedido (nombre, email, teléfono y, para envíos, la dirección), no podemos crear
        la cuenta ni procesar el pedido.
      </p>

      <h3 className="font-semibold text-foreground">6. Compartir datos con terceros</h3>
      <p>
        <strong>No vendemos tus datos personales.</strong> Compartimos información únicamente con:
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li><strong>Negocios y su personal:</strong> Los datos necesarios para procesar tus pedidos (nombre, teléfono y, para envíos, la dirección de entrega). Si el negocio asigna un repartidor, el repartidor ve esos mismos datos del pedido que entrega.</li>
        <li><strong>Proveedores de servicio:</strong> Railway (hosting de la aplicación y de la base de datos), Cloudinary (almacenamiento de imágenes y archivos), Resend (envío de emails), Google (inicio de sesión con Google), los servicios de notificaciones push de tu navegador (por ejemplo, Google, Apple o Mozilla) y OpenStreetMap (mapas y búsqueda de direcciones: cuando elegís un punto en el mapa, tu navegador envía esas coordenadas a OpenStreetMap para obtener la dirección).</li>
        <li><strong>Autoridades competentes:</strong> Cuando lo exija la ley.</li>
      </ul>
      <p>
        La base de datos de DeliGO se aloja en la infraestructura de Railway en los Estados Unidos. Los
        demás proveedores también pueden procesar o almacenar datos en servidores ubicados fuera de la
        República Argentina. Cada uno recibe sólo los datos necesarios para la función que presta.
      </p>

      <h3 className="font-semibold text-foreground">7. Seguridad de los datos</h3>
      <p>
        Implementamos medidas de seguridad técnicas y organizativas para proteger tus datos:
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li>Contraseñas protegidas con PBKDF2-HMAC-SHA256 y una sal aleatoria por contraseña: las contraseñas nuevas se procesan con 600.000 iteraciones, y las guardadas con el formato anterior (100.000 iteraciones) se actualizan al nuevo formato la próxima vez que iniciás sesión.</li>
        <li>Comunicaciones protegidas con HTTPS/TLS.</li>
        <li>Cookies de sesión httpOnly y seguras.</li>
        <li>Acceso restringido a datos personales por personal autorizado.</li>
      </ul>

      <h3 className="font-semibold text-foreground">8. Conservación de datos</h3>
      <p>
        Conservamos tus datos mientras tengas una cuenta activa. Podés eliminar tu cuenta desde tu
        perfil cuando no tengas pedidos en curso; la eliminación es inmediata. En ese momento borramos
        tu cuenta (nombre, email, teléfono, contraseña e identificador de Google), tus direcciones,
        favoritos, sesiones y las notificaciones dentro de la aplicación. Los pedidos y reseñas que hiciste se conservan para el
        registro de los negocios, pero sin tus datos de contacto: tu nombre se reemplaza por
        &quot;Usuario eliminado&quot; y se quitan el teléfono y la dirección. El texto y los archivos de
        los mensajes que enviaste en el chat de los pedidos se reemplazan por &quot;Mensaje no
        disponible&quot;. Si un negocio te había bloqueado, el bloqueo se conserva sin tu nombre, asociado
        al identificador del navegador, para que no pueda eludirse creando otra cuenta. También
        conservamos el registro de qué versión de estos documentos aceptaste y cuándo, como constancia de
        tu consentimiento.
      </p>
      <p>
        Algunas tareas terminan después de la eliminación: los archivos que adjuntaste en el chat se
        borran del servicio de almacenamiento en un proceso posterior, que se reintenta hasta
        completarse. Las copias de seguridad de la base de datos que conserva nuestro proveedor de
        infraestructura pueden contener tus datos hasta que esas copias se renuevan, y los registros
        técnicos del servicio y de los proveedores (por ejemplo, el de los emails enviados) pueden
        conservar datos técnicos durante el tiempo que cada uno los mantiene. Si habías activado las
        notificaciones push en un navegador, podés desactivarlas desde la configuración de ese navegador.
      </p>
      <p>
        Las estadísticas y análisis agregados que DeliGO elabore a partir de datos operativos pueden
        conservarse en forma agregada o anonimizada más allá de estos plazos, en la medida en que ya
        no permitan identificar a un usuario o negocio en particular.
      </p>

      <h3 className="font-semibold text-foreground">9. Derechos del titular</h3>
      <p>Tenés derecho a:</p>
      <ul className="list-disc pl-4 space-y-1">
        <li><strong>Acceder</strong> a tus datos personales.</li>
        <li><strong>Rectificar</strong> datos incorrectos.</li>
        <li><strong>Suprimir</strong> tu cuenta y datos.</li>
        <li><strong>Descargar</strong> una copia de los datos principales de tu cuenta (perfil, direcciones, favoritos, pedidos y reseñas) desde la opción &quot;Exportar mis datos&quot; de tu perfil.</li>
        <li><strong>Oponerte</strong> al tratamiento de tus datos.</li>
        <li><strong>Revocar</strong> tu consentimiento en cualquier momento.</li>
      </ul>
      <p>
        Podés usar las opciones de tu perfil o escribirnos a contacto@deligo.ar. Respondemos los pedidos
        de acceso dentro de los 10 días corridos y los de rectificación, actualización o supresión
        dentro de los 5 días hábiles (Ley 25.326, arts. 14 y 16). El acceso es gratuito a intervalos no
        inferiores a seis meses, salvo que acredites un interés legítimo para pedirlo antes. Podemos
        pedirte que acredites tu identidad.
      </p>
      <p>
        La Agencia de Acceso a la Información Pública, en su carácter de órgano de control de la Ley
        25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten
        afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de
        datos personales.
      </p>

      <h3 className="font-semibold text-foreground">10. Menores de edad</h3>
      <p>
        DeliGO no está dirigido a menores de 13 años. No recopilamos conscientemente datos de menores.
      </p>

      <h3 className="font-semibold text-foreground">11. Cambios en la política</h3>
      <p>
        Podemos actualizar esta política. Cada versión se publica en esta página con su fecha. Si un
        cambio afecta de manera significativa cómo tratamos tus datos, te lo avisaremos por email o
        dentro de la app antes de que entre en vigencia.
      </p>

      <h3 className="font-semibold text-foreground">12. Contacto</h3>
      <p>
        Para consultas sobre privacidad: <strong>contacto@deligo.ar</strong>
      </p>
    </div>
  )
}

// ============================================
// LEGAL CONTENT — Cookies Policy
// ============================================
export function CookiesContent() {
  const code = "bg-muted px-1 rounded text-xs"
  return (
    <div className="space-y-4 text-sm text-muted-foreground">
      <p><strong>Última actualización:</strong> Diciembre 2026</p>

      <h3 className="font-semibold text-foreground">1. ¿Qué son las cookies?</h3>
      <p>
        Las cookies son pequeños archivos de texto que se almacenan en tu dispositivo cuando visitás
        nuestro sitio. DeliGO usa cookies sólo para que la plataforma funcione de forma segura. También
        usa el almacenamiento local del navegador, que no es una cookie (ver punto 3).
      </p>

      <h3 className="font-semibold text-foreground">2. Cookies que usamos</h3>
      <p>
        Todas las cookies de DeliGO son propias y esenciales: las crea nuestro servidor, no se pueden
        leer desde el código de la página (httpOnly), viajan sólo por conexiones seguras (HTTPS) y no
        se usan con fines publicitarios.
      </p>

      <div className="space-y-3">
        <div>
          <p className="font-medium text-foreground">Sesión</p>
          <ul className="list-disc pl-4 space-y-1">
            <li><code className={code}>deligo_session_cliente</code>, <code className={code}>deligo_session_negocio</code> y <code className={code}>deligo_session_repartidor</code> — Mantienen iniciada la sesión de cada tipo de cuenta. Duran hasta 12 horas.</li>
            <li><code className={code}>deligo_session</code> — Sesión que se inicia al verificar tu email. Dura hasta 12 horas.</li>
            <li><code className={code}>deligo_operativo_session</code> — Sesión del personal de un negocio. Dura hasta 12 horas.</li>
            <li><code className={code}>deligo_operaciones_terminal</code> — Mantiene autorizado el dispositivo que un negocio usa como terminal de operaciones. Dura hasta 90 días.</li>
            <li><code className={code}>deligo_mesa_occupancy</code> — Recuerda la ocupación de una mesa del salón después de escanear su código QR, para pedir desde esa mesa. Dura hasta 6 horas.</li>
          </ul>
        </div>

        <div>
          <p className="font-medium text-foreground">Seguridad y prevención de abusos</p>
          <ul className="list-disc pl-4 space-y-1">
            <li><code className={code}>deligo_device</code> y <code className={code}>deligo_operativo_device</code> — Identificador aleatorio del navegador. No revela tu nombre ni identifica el hardware de tu dispositivo, pero es un dato seudónimo: cuando iniciás sesión o hacés un pedido se asocia a tu cuenta y pasa a ser un dato personal tuyo (ver la Política de Privacidad). Lo usamos para seguridad y para prevenir abusos. Si borrás las cookies o usás otro navegador se genera uno nuevo. Duran hasta un año.</li>
          </ul>
        </div>

        <div>
          <p className="font-medium text-foreground">Temporales</p>
          <ul className="list-disc pl-4 space-y-1">
            <li><code className={code}>google_oauth_state</code>, <code className={code}>google_oauth_role</code>, <code className={code}>google_oauth_pending</code>, <code className={code}>operativo_google_oauth_state</code> y <code className={code}>operativo_google_oauth_mode</code> — Protegen el ingreso con Google mientras se completa. Duran hasta 10 minutos.</li>
            <li><code className={code}>deligo_push_handoff</code> — Permite pasar las notificaciones push de una cuenta a otra en el mismo dispositivo. Dura hasta 10 minutos.</li>
          </ul>
        </div>

        <div>
          <p className="font-medium text-foreground">Cookies de terceros</p>
          <p>
            No usamos cookies de seguimiento ni de publicidad de terceros (Google Analytics, Meta Pixel,
            etc.). Si elegís ingresar con Google, la página de Google usa sus propias cookies, según la
            política de privacidad de Google.
          </p>
        </div>

        <p>
          El personal de DeliGO que administra la plataforma usa además cookies de sesión propias de su
          panel interno.
        </p>
      </div>

      <h3 className="font-semibold text-foreground">3. Almacenamiento local</h3>
      <p>
        Además de cookies, guardamos en tu navegador (<code className={code}>localStorage</code>) datos
        que sólo quedan en tu dispositivo:
      </p>
      <ul className="list-disc pl-4 space-y-1">
        <li><code className={code}>deligo-auth</code> — Datos básicos de tu perfil para mostrar la aplicación entre recargas. No contiene tu contraseña ni la sesión.</li>
        <li><code className={code}>deligo-cart-v2</code> — Tu carrito de compras.</li>
        <li><code className={code}>deligo-exploracion-v1</code> — La ubicación que elegiste para explorar locales.</li>
        <li><code className={code}>deligo-nav</code> — La última pestaña activa en la navegación.</li>
        <li><code className={code}>deligo-theme</code> — Tu preferencia de tema (claro/oscuro).</li>
        <li>Preferencias de la aplicación: si ya respondiste el aviso de instalación o de permisos, el sonido del escáner y el progreso de los tutoriales del panel del negocio.</li>
        <li>En el panel del negocio, borradores y operaciones pendientes, para no perderlos ni repetirlos si se corta la conexión.</li>
      </ul>
      <p>
        La aplicación instalable (PWA) también guarda en caché archivos de la interfaz para cargar más
        rápido.
      </p>

      <h3 className="font-semibold text-foreground">4. Gestión de cookies</h3>
      <p>
        Podés gestionar o eliminar las cookies y el almacenamiento local desde la configuración de tu
        navegador. Como todas nuestras cookies son esenciales, si las desactivás no vas a poder iniciar
        sesión ni hacer pedidos.
      </p>

      <h3 className="font-semibold text-foreground">5. Push notifications</h3>
      <p>
        Si activás las notificaciones push, almacenamos una suscripción de push en tu perfil. Podés
        desactivarla en cualquier momento desde Configuración en tu perfil.
      </p>

      <h3 className="font-semibold text-foreground">6. Contacto</h3>
      <p>
        Para consultas sobre cookies: <strong>contacto@deligo.ar</strong>
      </p>
    </div>
  )
}

// ============================================
// Legal Dialog — reusable for showing terms/privacy
// ============================================
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

type LegalDialogType = "terms" | "privacy"

interface LegalDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  type: LegalDialogType
}

export function LegalDialog({ open, onOpenChange, type }: LegalDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[80vh] p-0 gap-0">
        <DialogHeader className="p-6 pb-2">
          <DialogTitle className="text-lg">
            {type === "terms" ? "Términos y Condiciones" : "Política de Privacidad"}
          </DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-[65vh] px-6 pb-6">
          {type === "terms" ? <TermsContent /> : <PrivacyContent />}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
