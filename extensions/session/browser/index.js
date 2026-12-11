/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2025 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

let utils;
let backboneEvents;
let layerTree;
let sessionInstance = false;
let userName = null;
let properties = null;
let isStatusChecked = false;
let anchor;
let exId = `login-modal-body`;
const React = require("react");
const {createRoot} = require("react-dom/client");
let authWin;
const config = require('../../../config/config.js');
const gc2Client = require('../../../browser/modules/gc2Client');


// Seconds between checks of whether the user is still signed in. 0 turns the check off
const CHECK_INTERVAL = config?.extensionConfig?.session?.checkInterval ?? 60;
const EXPIRED_MODAL_ID = `session-expired-modal`;
// The origins of pages that may sign a user in with a token of an external OpenID provider, when Vidi is
// embedded in them or opened by them. Without the option all pages may: the token is checked by GC2.
const SIGN_IN_ORIGINS = config?.extensionConfig?.session?.signInOrigins;
let checkTimer = null;
// A user is signed in when there is a token for the v4 API of GC2 that works: Vidi has no session on the
// server (see MIGRATION_V4.md). "starting" is while the token is looked at when the page is opened.
let signedIn = false;
let starting = false;
// A print is made by a browser on the server, which is signed in as the user with a copy of the token.
// It tells nobody that the token has expired.
const IS_PRINT = (() => {
    const params = new URLSearchParams(window.location.search);
    return params.has(`px`) && params.has(`py`);
})();

/**
 * Checks that the user is still signed in, and renews the token when it's about to expire. The user is
 * told when the token is gone: it can't be renewed any more (the listener set up in set() tells that too),
 * or the user has signed out in another tab.
 */
const checkSignIn = (parent) => {
    if (!signedIn) {
        return;
    }
    gc2Client.getAccessToken().then(token => {
        if (!token) {
            signInExpired(parent);
        }
    });
};

/**
 * Starts checking if the user is still signed in
 */
const startSessionCheck = (parent) => {
    stopSessionCheck();
    if (!(CHECK_INTERVAL > 0) || IS_PRINT) {
        return;
    }
    checkTimer = setInterval(() => checkSignIn(parent), CHECK_INTERVAL * 1000);
};

const stopSessionCheck = () => {
    if (checkTimer !== null) {
        clearInterval(checkTimer);
        checkTimer = null;
    }
};

/**
 * Sets the interface to the signed in state, with the user the token tells about
 *
 * @param {Object}  user    As gc2Client.getUser() gives it
 * @param {Boolean} refresh If what is shown must be fetched again as the user
 */
const setSignedIn = (parent, user, refresh) => {
    signedIn = true;
    userName = user.userName;
    properties = user.properties;
    backboneEvents.get().trigger(`session:authChange`, true);
    if (sessionInstance) {
        sessionInstance.setState({
            sessionScreenName: user.userName,
            statusText: `${__("Signed in as")} ${user.userName}${user.email ? ` (${user.email})` : ``}`,
            alertClass: "success",
            btnText: __("Sign out"),
            auth: true
        });
    }
    $(".gc2-session-lock").show();
    $(".gc2-session-unlock").hide();
    $(".gc2-session-btn-text").html(user.userName);
    if (refresh) {
        parent.update();
    }
    startSessionCheck(parent);
};

/**
 * Sets the interface to the signed out state and removes the tokens
 *
 * @param {Boolean} refresh If what is shown must be fetched again as nobody
 */
const setSignedOut = (parent, refresh = true) => {
    signedIn = false;
    stopSessionCheck();
    gc2Client.clearTokens();
    backboneEvents.get().trigger(`session:authChange`, false);
    if (sessionInstance) {
        sessionInstance.setState({
            statusText: __("Not signed in"),
            alertClass: "info",
            btnText: __("Sign in"),
            auth: false
        });
    }
    $(".gc2-session-lock").hide();
    $(".gc2-session-unlock").show();
    $(".gc2-session-btn-text").html(__("Sign in"))
    userName = null;
    properties = null;
    if (refresh) {
        parent.update();
    }
};

/**
 * Tells the page Vidi is embedded in or opened by something about the sign in. The name of the frame is
 * sent along as with the other callbacks of the embed API (public/js/embed.js). No tokens are sent.
 */
const tellEmbedder = (message, target, origin = `*`) => {
    const embedder = target || (window.parent !== window ? window.parent : window.opener);
    if (!embedder) {
        return;
    }
    try {
        // A page without an origin of its own (a file, a sandboxed frame) can't be named as the receiver
        embedder.postMessage({...message, method: new URLSearchParams(window.location.search).get(`readyCallback`)}, origin === `null` ? `*` : origin);
    } catch (e) {
    }
};

/**
 * The page Vidi is embedded in, or opened by, has sent a token of the external OpenID provider of GC2,
 * where the user is signed in already. It's traded for a token of GC2, and the user is signed in
 * without the sign in page. The page is told how it went.
 */
const signInWithProviderToken = (parent, event) => {
    // Only the page around Vidi may sign a user in, and not a frame inside Vidi or Vidi itself
    const fromEmbedder = event.source && event.source !== window && (event.source === window.parent || event.source === window.opener);
    if (!fromEmbedder || (Array.isArray(SIGN_IN_ORIGINS) && !SIGN_IN_ORIGINS.includes(event.origin))) {
        console.warn(`A sign in from ${event.origin} was refused`);
        return;
    }
    gc2Client.exchangeToken(event.data.token, {
        tokenType: event.data.tokenType,
        superuser: event.data.superuser === true
    }).then(user => {
        if (!user) {
            throw Object.assign(new Error(`The token of GC2 tells of no user`), {status: 400, code: `invalid_grant`});
        }
        // The message about a sign in that expired is taken away: the user is signed in again
        try {
            bootstrap.Modal.getInstance(document.getElementById(EXPIRED_MODAL_ID))?.hide();
        } catch (e) {
        }
        starting = false;
        setSignedIn(parent, user, true);
        tellEmbedder({type: `signInCallback`, success: true, user: {userName: user.userName, email: user.email, database: user.database, superUser: user.superUser}}, event.source, event.origin);
    }).catch(error => {
        // The user stays as before: signed in with the tokens there were, or as nobody
        console.warn(`Could not sign in with the token of the provider`, error);
        tellEmbedder({type: `signInCallback`, success: false, status: error.status || null, error: error.code || null, message: error.message}, event.source, event.origin);
    });
};

/**
 * The token expired and could not be renewed, so the user is signed out without having asked for it:
 * reset the interface and tell the user
 */
const signInExpired = (parent) => {
    // Already handled: the check and the listener for a token that can't be renewed can both tell
    if (IS_PRINT || (!signedIn && !starting)) {
        return;
    }
    // When the page is opened, everything is fetched without a token already
    const refresh = !starting;
    starting = false;
    setSignedOut(parent, refresh);
    // A page that signed the user in with a token of a provider can do it again with a new one
    tellEmbedder({type: `signInExpired`});
    let el = document.getElementById(EXPIRED_MODAL_ID);
    if (!el) {
        document.body.insertAdjacentHTML('beforeend', `
            <div class="modal fade" id="${EXPIRED_MODAL_ID}" tabindex="-1" aria-labelledby="${EXPIRED_MODAL_ID}-label" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered">
                    <div class="modal-content">
                        <div class="modal-header">
                            <h5 class="modal-title" id="${EXPIRED_MODAL_ID}-label">${__("You have been signed out")}</h5>
                            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${__("Close")}"></button>
                        </div>
                        <div class="modal-body">${__("Your session has expired. Sign in again to continue.")}</div>
                        <div class="modal-footer">
                            <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">${__("Close")}</button>
                        </div>
                    </div>
                </div>
            </div>`);
        el = document.getElementById(EXPIRED_MODAL_ID);
    }
    try {
        bootstrap.Modal.getOrCreateInstance(el).show();
    } catch (e) {
        console.warn("Session expired modal could not be shown");
    }
};

/**
 *
 * @type {{set: module.exports.set, init: module.exports.init}}
 */
module.exports = {
    set: function (o) {
        let parent = this;
        utils = o.utils;
        backboneEvents = o.backboneEvents;
        layerTree = o.layerTree;
        anchor = o.anchor;
        // The token can't be renewed any more, or GC2 doesn't accept it
        gc2Client.onExpired(() => signInExpired(parent));
        // A tab that has been asleep is checked when it's shown again, and not at the next interval
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === `visible` && checkTimer !== null) {
                checkSignIn(parent);
            }
        });
        // The sign in page (public/openid.html) has got the tokens and put them where gc2Client reads them
        window.addEventListener("message", (event) => {
            // From the embed API: sign in with a token of an external OpenID provider, and sign out
            if (event.data?.method === `signIn`) {
                signInWithProviderToken(parent, event);
                return;
            }
            if (event.data?.method === `signOut`) {
                // The page that signed the user in also signs the user out at the provider
                if (event.source && event.source !== window && (event.source === window.parent || event.source === window.opener) && signedIn) {
                    setSignedOut(parent);
                }
                return;
            }
            if (event.data?.type === 'gc2-auth-complete') {
                const user = gc2Client.getUser();
                if (user) {
                    setSignedIn(parent, user, true);
                }
                if (authWin) {
                    authWin.close();
                }
            }
        });
        return this;
    },
    init: function () {
        let parent = this;
        let React = require('react');
        let modal;
        try {
            modal = new bootstrap.Offcanvas('#login-modal');
            document.querySelector(".sign-in-btn")?.classList.remove("d-none");
        } catch (e) {
            console.warn("Login modal is not initialized.")
        }


        // Check if signed in
        //===================
        class Status extends React.Component {
            render() {
                return <h6>
                   <span className={"badge bg-" + this.props.alertClass + " text-nowrap"}>
                        {this.props.statusText}
                    </span>
                </h6>
            }
        }

        class Session extends React.Component {
            constructor(props) {
                super(props);

                this.state = {
                    sessionScreenName: "",
                    sessionPassword: "",
                    statusText: __("Type your user name and password"),
                    alertClass: "info",
                    btnText: __("Sign in"),
                    auth: false
                };

                this.validateForm = this.validateForm.bind(this);
                this.handleChange = this.handleChange.bind(this);
                this.handleSubmit = this.handleSubmit.bind(this);
            }

            validateForm() {
                return this.state.sessionScreenName.length > 0 && this.state.sessionPassword.length > 0 || this.state.auth;
            }

            handleChange(event) {
                this.setState({
                    [event.target.id]: event.target.value
                });
            }

            handleSubmit(event) {
                let me = this;
                event.preventDefault();
                if (!me.state.auth) {
                    authWin = utils.popupCenter("/openid.html", 600, 800, "Sign in");
                } else {
                    // The tokens are removed, and with them the cookie the server has. GC2 is then asked
                    // to sign the user out too.
                    setSignedOut(parent);
                    // GC2 signs the user out at an external OpenID provider too, when one is set up
                    authWin = utils.popupCenter(window.gc2Options.host + '/signout?redirect_uri=' + encodeURIComponent(window.location.origin + '/openid.html'), 600, 800, "Sign out");
                }
            }

            componentDidMount() {
                const signedOut = () => {
                    backboneEvents.get().trigger(`session:authChange`, false);
                    $(".gc2-session-lock").hide();
                    $(".gc2-session-unlock").show();
                };
                if (!gc2Client.hasTokens()) {
                    signedOut();
                    // The tokens were there, but turned out to be expired when meta data was fetched
                    if (gc2Client.hasExpired()) {
                        starting = true;
                        signInExpired(parent);
                    }
                    isStatusChecked = true;
                    return;
                }
                // There are tokens from a sign in. The user is signed in if the access token works or can
                // be renewed. If not, the user is told, as the page would else just open as for nobody.
                starting = true;
                gc2Client.getAccessToken().then(token => {
                    const user = token ? gc2Client.getUser() : false;
                    if (user) {
                        starting = false;
                        setSignedIn(parent, user, false);
                    } else if (IS_PRINT) {
                        starting = false;
                        signedOut();
                    } else {
                        signInExpired(parent);
                    }
                    isStatusChecked = true;
                });
            }

            authenticated() {
                return this.state.auth;
            }

            render() {
                return (
                    <div className="login">
                        <form onSubmit={this.handleSubmit}>
                            <Status statusText={this.state.statusText} alertClass={this.state.alertClass}/>
                            <div className="row g-3 align-items-center">
                                <div className="col-2">
                                    <button
                                        type="submit"
                                        // disabled={!this.validateForm()}
                                        className="btn btn-outline-primary text-nowrap"
                                    >
                                        {this.state.btnText}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                );
            }
        }

        if (document.getElementById(exId)) {
            createRoot(document.getElementById(exId)).render(<Session
                ref={instance => { sessionInstance = instance }}
            />)
        } else {
            console.warn(`Unable to find the container for session extension (element id: ${exId})`);
        }
    },

    isAuthenticated() {
        if (sessionInstance) {
            return sessionInstance.authenticated();
        } else {
            return false;
        }
    },

    isAuthenticatedPromise: function () {
        return gc2Client.getAccessToken().then(token => !!token);
    },


    update: function () {
        backboneEvents.get().trigger("refresh:auth");
        backboneEvents.get().trigger("refresh:meta");
    },

    getUserName: function () {
        return userName;
    },

    getProperties: function () {
        return properties;
    },

    isStatusChecked: () => {
        return isStatusChecked;
    }

};

