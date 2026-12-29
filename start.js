/*
 * Loads the newest copy of every other file each time the page opens, so updates show up by themselves.
 * This file and vehicleRecords.html may stay saved in browsers for a long time: avoid changing them.
 */
(function () {
  'use strict';
  var FILES = ['demoData.js', 'downloads.js', 'myGeotabData.js', 'vehicleRecords.js'];
  var here = (document.currentScript && document.currentScript.src) || '';
  var folder = /\/start\.js(\?|$)/.test(here) ? here.replace(/start\.js.*$/, '') : 'https://shimmysalczer.github.io/vehiclerecords/';
  var fresh = '?t=' + Date.now(); // A new address every time, so no saved copy is used.

  // vehicleRecords.js needs to know this, and it can't tell once window.geotab is made below.
  window.vrStart = { insideMyGeotab: typeof window.geotab !== 'undefined' };

  function add(tag, props) {
    return new Promise(function (resolve, reject) {
      var node = document.createElement(tag);
      Object.keys(props).forEach(function (key) { node[key] = props[key]; });
      node.onload = resolve;
      node.onerror = function () { reject(new Error((props.src || props.href).split('/').pop().split('?')[0])); };
      document.head.appendChild(node);
    });
  }

  // MyGeotab may ask for the page before the files have arrived. This stands in until they have.
  var real = null;
  window.geotab = window.geotab || {};
  window.geotab.addin = window.geotab.addin || {};
  window.geotab.addin.vehicleRecords = function () {
    return {
      initialize: function (api, state, callback) {
        callback();
        ready.then(function (page) { if (page) { page.initialize(api, state, function () {}); } });
      },
      focus: function (api, state) { ready.then(function (page) { if (page) { page.focus(api, state); } }); },
      blur: function () { if (real) { real.blur(); } }
    };
  };

  var ready = add('link', { rel: 'stylesheet', href: folder + 'vehicleRecords.css' + fresh }).then(function () {
    // async = false keeps the files running in this order.
    return Promise.all(FILES.map(function (name) { return add('script', { src: folder + name + fresh, async: false }); }));
  }).then(function () {
    real = window.geotab.addin.vehicleRecords(); // vehicleRecords.js has put the real page here.
    return real;
  }).catch(function (error) {
    var root = document.getElementById('vehicleRecords');
    if (root) { root.textContent = 'Vehicle Records could not load ' + error.message + '. Check your internet connection, then refresh the page.'; }
    return null;
  });
}());
