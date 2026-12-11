.. _embed:

#################################################################
Indlejring af Vidi på andre hjemmesider
#################################################################

.. topic:: Overview

    :Date: |today|
    :Vidi-version: UNRELEASED
    :Forfattere: `mapcentia <https://github.com/mapcentia>`_

.. contents::
    :depth: 4

.. _embed_script:

*****************************************************************
Embed.js script
*****************************************************************

Vidi kan indlejres på en hjemmeside vha. embed.js scriptet. Dette script skal loades på hjemmesiden, hvor Vidi skal indlejres.

Scriptet skal ikke nødvendigvis hentes fra samme server, hvor Vidi findes. Man kan fx selv hoste scriptet eller placere det inline på sin hjemmeside.

.. code-block:: html

    <script src="https://vidi.swarm.gc2.io/js/embed.js"></script>

Scriptet kan både placeres i toppen og bunden af hjemmesiden.

.. _embed_div:

*****************************************************************
Indlejring af Vidi
*****************************************************************

Indlejring af Vidi sker ved at placere et ``div`` element på hjemmeside, hvor Vidi ønskes placeret. En række ``data`` attributer styrer hvordan kortet vises.

.. code-block:: html

    <div data-vidi-token="eyJ0aXRsZSI......" data-vidi-width="800px" data-vidi-height="600px"></div>

Der en række data attributer, som skal/kan sættes:

* **data-vidi-token (obligatorisk)**
 * Projektets "token" som indeholder state-id, host, database mv. Skal angives. Læse mere om :ref:`project`
* **data-vidi-width (valgfri)**
 * Bredde på kort. Standard 100%
* **data-vidi-height (valgfri)**
 * Højde på kort. standard 100%
* **data-vidi-tmpl (valgfri)**
 * Hvilken template kortet skal bruge. Standard embed.tmpl, som er en template beregnet til indlejring.
* **data-vidi-use-config (valgfri)**
 * Kan sættes til "true" og derved bruges config'en fra token, hvis den indeholder en config.
* **data-vidi-use-schema (valgfri)**
 * Kan sættes til "true" og derved bruges schemaet fra token, hvis den indeholder et schema.
* **data-vidi-host (valgfri)**
 * Kan sættes til en host (fx "https://example.com") som bruges i stedet for host angivet i token.
* **data-vidi-frame-name (valgfri)**
 * Navn på det indsatte kort. Dette er nødvendig hvis :ref:`embed_api` skal anvendes.
* **data-vidi-no-tracking (valgfri)**
 * Kan sættes til "true" for at undgå at Vidi's tracking cookie bliver sat. Cookien anvendes bl.a til anonyme projekter og print, hvilket der typisk ikke er behov for på indlejrede kort.
* **data-vidi-schemata (valgfri)**
 * Kan sættes til en valid :ref:`configjs_schemata` tekststreng. Matchende lag bliver hentet ind sammen med hvad, der må være angivet i en evt. config.
* **data-vidi-title (valgfri)**
 * Sætter `title` attributen på iframen.

Følgende attributer styrer hvilke funktioner, der skal være synlige.

Følgende funktioner er synlige, men kan sættes til "none" hvis funktionerne skal skjules:

* **data-vidi-brand (valgfri)**
 * Brandnavn.
* **data-vidi-search (valgfri)**
 * Søgeboksen.
* **data-vidi-history (valgfri)**
 * Forrige/næste udsnit knapperne.
* **data-vidi-legend (valgfri)**
 * Signatur-knappen.
* **data-vidi-layer (valgfri)**
 * Lag-knappen.
* **data-vidi-background (valgfri)**
 * Baggrund-knappen.
* **data-vidi-fullscreen (valgfri)**
 * Fuldskærms-knappen.
* **data-vidi-about (valgfri)**
 * Om-knappen.
* **data-vidi-location (valgfri)**
 * Find-mig-knappen.
* **data-vidi-signin (valgfri)**
 * Login-knappen.*
* **data-vidi-toggler (valgfri)**
 * Navbar toggle-knappen, som vises i på smal skærm.

Følgende funktioner er skjulte, men kan sættes til "inline" hvis funktionerne skal være synlige:

* **data-vidi-measurement (valgfri)**
 * Måleværktøjet.
* **data-vidi-boxzoom (valgfri)**
 * "Elastik"-zoom-knappen.
* **data-vidi-reset (valgfri)**
 * Reset-knappen.
* **data-vidi-clear (valgfri)**
 * Ryd-kort-knappen.
* **data-vidi-screenshot (valgfri)**
 * Screenshot-knappen.



.. _embed_api:

*****************************************************************
Embed API
*****************************************************************

Embed scriptet udstiller et API, så det er muligt at ændre Vidi's tilstand og definere callback funtioner fra den hjemmeside det er indlejret på.

Pt. er der to funktioner udstillet gennem API'et:

.. role:: raw-html(raw)
    :format: html

.. csv-table:: Embed API
   :header: "Funktion", "Beskrivelse"

   "embedApi.switchLayer(<string> *layername*, <bool> *on*, <string> *frame*)", "Tænder/slukker et lag. :raw-html:`<br />`  :raw-html:`<br />` Fx ``embedApi.switchLayer('planer.lokalplan', true, 'plankort')``"
   "embedApi.allOff(<string> *frame*)", "Slukker alle tændte lag :raw-html:`<br />`  :raw-html:`<br />` Fx ``embedApi.allOff('plankort')``"

**Callbacks**

Det muligt at definere callback funktioner for 1) når Vidi er loaded og klar og 2) når aktive lag fra projektet er loaded [#readyOrder]_. Callbacks kan anvendes til at automatisk at kalde API metoder, efter Vidi og lag er færdig-loaded.

Hvis et kort er indlejret med ``data-vidi-frame-name="kort1"`` kan callbacks defineres på følgende måde:

.. code-block:: JavaScript

    embedApi.vidiReady["kort1"] = () => {
        console.log("Vidi er klar")
    }

.. code-block:: JavaScript

    embedApi.activeLayersReady["kort1"] = () => {
        console.log("Aktive lag er klar")
    }

**Log ind med et token fra en ekstern OpenID-udbyder**

Er brugeren allerede logget ind på hjemmesiden hos den OpenID-udbyder (fx Keycloak), som GC2 er sat op med, kan hjemmesiden logge brugeren ind i det indlejrede kort uden en login-side. Hjemmesiden giver Vidi brugerens token fra udbyderen, og Vidi bytter det hos GC2 til et GC2-token (token exchange).

.. csv-table:: Embed API - log ind
   :header: "Funktion", "Beskrivelse"

   "embedApi.signIn(<string> *token*, <string> *frame*, <object> *options*)", "Logger brugeren ind med et ID-token eller access-token (JWT) fra udbyderen. *options* kan udelades: ``tokenType`` er ``'id_token'`` (standard) eller ``'access_token'``, og ``superuser: true`` logger ind som databasens ejer, hvis brugerens claims tillader det. :raw-html:`<br />`  :raw-html:`<br />` Fx ``embedApi.signIn(idToken, 'kort1')``"
   "embedApi.signOut(<string> *frame*)", "Logger brugeren ud af Vidi. Brugeren logges ikke ud hos udbyderen."

Kald ``signIn`` når Vidi er klar. Resultatet og et udløbet login meldes tilbage med callbacks:

.. code-block:: JavaScript

    embedApi.vidiReady["kort1"] = () => {
        embedApi.signIn(idToken, "kort1")
    }
    embedApi.signedIn["kort1"] = (result) => {
        if (result.success) {
            console.log("Logget ind som", result.user.userName)
        } else {
            // Fx 400 "invalid_grant": GC2 godtager ikke tokenet
            console.log("Kunne ikke logge ind", result.status, result.error, result.message)
        }
    }
    embedApi.signInExpired["kort1"] = () => {
        // GC2-tokenet er udløbet og kan ikke fornys (ca. et døgn efter login). Log ind igen med et nyt token
        embedApi.signIn(nytIdToken, "kort1")
    }

Forudsætninger:

* GC2 skal være sat op med udbyderen, og tokenet skal være udstedt til en klient, GC2 stoler på (``trustedClientIds`` i GC2's ``openIdConfig``). Ellers afvises tokenet.
* Brugeren logges ind i den database, kortet viser. Lykkes det ikke, forbliver kortet som det var, dvs. uden login.
* Tokenet sendes kun til den Vidi, iframen er oprettet med. I Vidi kan det begrænses, hvilke hjemmesider der må logge en bruger ind, med ``extensionConfig.session.signInOrigins``, fx ``["https://portal.example.com"]``. Uden indstillingen må alle, da tokenet under alle omstændigheder kontrolleres af GC2.
* Ligger hjemmesiden og Vidi på hvert sit domæne (fx ``portal.dk`` og ``kort.dk``), blokerer browsere typisk Vidis cookie i iframen. Så vises lag, der kræver login og tegnes som almindelige billedfliser, ikke. Læg Vidi på et underdomæne af samme domæne som hjemmesiden (fx ``kort.portal.dk``) for at undgå det.

.. [#readyOrder] Et projekts aktive lag loades først efter Vidi har meldt loaded og klar.
