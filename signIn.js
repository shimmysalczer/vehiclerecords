/*
 * Sign-in for records.html, the page outside MyGeotab. Not used inside MyGeotab.
 * The password goes only to Geotab and is never saved. The session is kept in memory, so closing or refreshing the page ends it here.
 * Only the database name is remembered in the browser.
 */
(function () {
  'use strict';
  var DATABASE_KEY = 'vr-database';
  var FIRST_SERVER = 'my.geotab.com';

  // Sends one request to Geotab and gives back its result.
  async function send(server, method, params) {
    var response = await fetch('https://' + server + '/apiv1', {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: method, params: params })
    });
    var answer = await response.json();
    if (answer.error) {
      var problem = new Error(answer.error.message || 'MyGeotab reported a problem');
      problem.name = (answer.error.data && answer.error.data.type) || answer.error.name || 'Error';
      throw problem;
    }
    return answer.result;
  }

  // Signs in, then gives back an object that works like the one MyGeotab gives its add-ins.
  async function signIn(database, userName, password) {
    var result = await send(FIRST_SERVER, 'Authenticate', { database: database, userName: userName, password: password });
    // Geotab may answer that this database lives on another of its servers.
    var server = !result.path || result.path === 'ThisServer' ? FIRST_SERVER : result.path;
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.geotab\.com$/i.test(server)) { throw new Error('MyGeotab gave an unexpected server name'); }
    var credentials = result.credentials;
    return {
      server: 'https://' + server,
      getSession: function (done) { done(credentials); },
      call: function (method, params, done, failed) {
        send(server, method, Object.assign({}, params, { credentials: credentials })).then(done, function (error) { failed(error.message, error); });
      }
    };
  }

  function explain(error) {
    if (error.name === 'InvalidUserException') { return 'MyGeotab did not accept this sign-in. Check the company, email and password.'; }
    if (error.name === 'DbUnavailableException') { return 'MyGeotab could not find that company, or it is not available right now.'; }
    if (error.name === 'OverLimitException') { return 'Too many tries. Wait a minute, then try again.'; }
    if (error.name === 'TypeError') { return 'MyGeotab could not be reached. Check your internet connection.'; }
    return 'Sign-in did not work. Message for Claude: ' + error.name + ', ' + error.message;
  }

  // Shows the sign-in form. ready(api) is called once the person is signed in.
  window.vrSignIn = function (root, ready) {
    function field(label, props) {
      var box = document.createElement('label'), text = document.createElement('span'), input = document.createElement('input');
      box.className = 'vr-field';
      text.textContent = label;
      Object.keys(props).forEach(function (key) { input.setAttribute(key, props[key]); });
      input.required = true;
      box.appendChild(text); box.appendChild(input); form.appendChild(box);
      return input;
    }
    var form = document.createElement('form');
    form.className = 'vr-card';
    form.style.cssText = 'max-width:400px;margin:10vh auto 0;display:grid;gap:16px';
    var title = document.createElement('h1');
    title.className = 'vr-h2';
    title.textContent = 'Vehicle Records';
    form.appendChild(title);
    var database = field('Company (the word after my.geotab.com/ in the address)', { name: 'database', type: 'text', autocomplete: 'organization', autocapitalize: 'none', spellcheck: 'false' });
    var userName = field('MyGeotab email', { name: 'username', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
    var password = field('MyGeotab password', { name: 'password', type: 'password', autocomplete: 'current-password' });
    try { database.value = localStorage.getItem(DATABASE_KEY) || ''; } catch (e) { /* not remembered in this browser */ }
    var submit = document.createElement('button');
    submit.type = 'submit'; submit.className = 'vr-btn vr-primary'; submit.textContent = 'Sign in';
    var message = document.createElement('p');
    message.setAttribute('role', 'alert'); message.style.margin = '0';
    form.appendChild(submit); form.appendChild(message);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit.disabled = true;
      message.textContent = 'Signing in\u2026';
      signIn(database.value.trim(), userName.value.trim(), password.value).then(function (api) {
        password.value = '';
        try { localStorage.setItem(DATABASE_KEY, database.value.trim()); } catch (e) { /* not remembered in this browser */ }
        ready(api);
      }).catch(function (error) {
        submit.disabled = false;
        message.textContent = explain(error);
        password.focus();
      });
    });
    root.textContent = '';
    root.appendChild(form);
    (database.value ? userName : database).focus();
  };
}());
