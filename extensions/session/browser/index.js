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

// Auto login starts the session on the server with a password, so there is no token in the browser
const AUTO_LOGIN = !!config?.extensionConfig?.session?.autoLogin;

// Seconds between checks of whether the session is still alive. 0 turns the check off
const CHECK_INTERVAL = config?.extensionConfig?.session?.checkInterval ?? 60;
const EXPIRED_MODAL_ID = `session-expired-modal`;
let checkTimer = null;

/**
 * Starts checking if the session is still alive
 */
const startSessionCheck = (parent) => {
    stopSessionCheck();
    if (!(CHECK_INTERVAL > 0)) {
        return;
    }
    checkTimer = setInterval(() => {
        fetch("/api/session/check").then(response => response.ok ? response.json() : null).then(data => {
            // No answer or an error is not taken as a dead session
            if (data && data.authenticated === false && checkTimer !== null) {
                sessionExpired(parent);
            }
        }).catch(() => {
        });
        // Renews the token for the v4 API of GC2 when it's about to expire. If it can't be renewed, the
        // listener set up in set() ends the session.
        if (!AUTO_LOGIN) {
            gc2Client.getAccessToken();
        }
    }, CHECK_INTERVAL * 1000);
};

const stopSessionCheck = () => {
    if (checkTimer !== null) {
        clearInterval(checkTimer);
        checkTimer = null;
    }
};

/**
 * Sets the interface to the signed out state
 */
const setSignedOut = (parent) => {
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
    parent.update();
};

/**
 * Ends the session on the server and tells the user. The session on the server (used by the proxies of
 * Vidi) and the token (used for the v4 API of GC2) must go together: with only one of them the user would
 * look signed in, but not see the layers that need a login.
 */
const endSession = (parent) => {
    fetch("/api/session/stop").catch(() => {
    }).then(() => {
        sessionExpired(parent);
    });
};

/**
 * The session died without the user signing out: reset the interface and tell the user
 */
const sessionExpired = (parent) => {
    // Already handled: the session on the server and the token can both tell that the user is signed out
    if (checkTimer === null && userName === null && sessionInstance && !sessionInstance.authenticated()) {
        return;
    }
    setSignedOut(parent);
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
        // The token can't be renewed any more
        gc2Client.onExpired(() => {
            if (!AUTO_LOGIN && sessionInstance && sessionInstance.authenticated()) {
                endSession(parent);
            }
        });
        window.addEventListener("message", (event) => {
            if (event.data.type === 'gc2-auth-complete') {
                const data = event.data.data;
                backboneEvents.get().trigger(`session:authChange`, true);
                if (sessionInstance) {
                    sessionInstance.setState({
                        statusText: `${__("Signed in as")} ${data.screen_name} (${data.email})`,
                        alertClass: "success",
                        btnText: __("Sign out"),
                        auth: true
                    });
                }
                $(".gc2-session-lock").show();
                $(".gc2-session-unlock").hide();
                $(".gc2-session-btn-text").html(data.screen_name)
                userName = data.screen_name;
                properties = data.properties;
                parent.update();
                startSessionCheck(parent);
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
                    $.ajax({
                        dataType: 'json',
                        url: "/api/session/stop",
                        type: "GET",
                        success: function () {
                            setSignedOut(parent);
                            if (window?.gc2Options?.openIdConfig?.logoutUri) {
                                authWin = utils.popupCenter(window.gc2Options.openIdConfig.logoutUri + '?client_id=', 600, 800, "Sign out");
                            } else {
                                authWin = utils.popupCenter(window.gc2Options.host + '/signout?redirect_uri=' + decodeURIComponent(window.location.origin + '/openid.html'), 600, 800, "Sign out");
                            }
                        },
                        error: function (error) {
                            console.error(error.responseJSON);
                        }
                    });
                }
            }

            componentDidMount() {
                let me = this;

                $.ajax({
                    dataType: 'json',
                    url: "/api/session/status",
                    type: "GET",
                    success: function (data) {
                        // A session without a token that works can't be used: see endSession()
                        if (data.status.authenticated && !AUTO_LOGIN && !gc2Client.hasUsableTokens()) {
                            isStatusChecked = true;
                            me.setState({auth: true});
                            endSession(parent);
                            return;
                        }
                        // And a token without a session is left over from a session that has ended
                        if (!data.status.authenticated && gc2Client.hasTokens()) {
                            gc2Client.clearTokens();
                            // Meta data may have been fetched with the token already. Fetch it again as
                            // anonymous when the layer tree is built.
                            (function poll() {
                                if (!layerTree.isBeingBuilt()) {
                                    backboneEvents.get().trigger("refresh:meta");
                                } else {
                                    setTimeout(() => poll(), 100)
                                }
                            }())
                        }
                        if (data.status.authenticated) {
                            backboneEvents.get().trigger(`session:authChange`, true);
                            me.setState({sessionScreenName: data.status.screen_name});
                            me.setState({statusText: `${__("Signed in as")} ${data.status.screen_name} (${data.status.email})`});
                            me.setState({alertClass: "success"});
                            me.setState({btnText: __("Sign out")});
                            me.setState({auth: true});
                            $(".gc2-session-lock").show();
                            $(".gc2-session-unlock").hide();
                            userName = data.status.screen_name;
                            properties = data.status.properties;
                            $(".gc2-session-btn-text").html(userName);
                            startSessionCheck(parent);
                            // True if auto login happens. When reload meta
                            if (data?.screen_name && data?.status?.authenticated) {
                                // Wait for layer tree to be built before reloading
                                (function poll() {
                                    if (!layerTree.isBeingBuilt()) {
                                        backboneEvents.get().trigger("refresh:meta");
                                    } else {
                                        setTimeout(() => poll(), 100)
                                    }
                                }())
                            }
                        } else {
                            backboneEvents.get().trigger(`session:authChange`, false);

                            $(".gc2-session-lock").hide();
                            $(".gc2-session-unlock").show();
                        }
                        isStatusChecked = true;
                    },
                    error: function (error) {
                        console.error(error.responseJSON);
                    }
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
        return new Promise((resolve, reject) => {
            fetch("/api/session/status").then(response => {
                response.json().then(data => {
                    if (data.status.authenticated) {
                        resolve(true);
                    } else {
                        resolve(false);
                    }
                })
            })
        })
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

