(function () {
  // 1. Theme toggle
  var toggleBtn = document.getElementById('theme-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function () {
      var root = document.documentElement;
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try {
        localStorage.setItem('blog-theme', next);
      } catch (e) {}
    });
  }

  // 2. Home category filter
  var pills = document.querySelectorAll('.cat-pill');
  var items = document.querySelectorAll('#ledger-list .ledger-item');
  if (pills.length && items.length) {
    pills.forEach(function (pill) {
      pill.addEventListener('click', function () {
        var selected = pill.getAttribute('data-cat');
        pills.forEach(function (p) {
          p.classList.toggle('is-active', p === pill);
        });
        items.forEach(function (item) {
          var cat = item.getAttribute('data-cat');
          item.hidden = selected !== 'all' && cat !== selected;
        });
      });
    });
  }

  // 3. Wrap wide tables for clean mobile horizontal scrolling
  var postContent = document.getElementById('post-content');
  if (postContent) {
    postContent.querySelectorAll('table').forEach(function (table) {
      if (table.parentElement && table.parentElement.classList.contains('table-wrap')) {
        return;
      }
      var wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    });
  }

  // 4. Copy button on fenced code blocks
  if (postContent) {
    postContent.querySelectorAll('pre').forEach(function (pre) {
      if (pre.closest('.language-mermaid')) return;
      var code = pre.querySelector('code');
      if (!code) return;
      var host = pre.closest('div.highlighter-rouge') || pre;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.textContent = '复制';
      btn.setAttribute('aria-label', '复制代码');
      btn.addEventListener('click', function () {
        var text = code.innerText || code.textContent || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            btn.textContent = '已复制';
            btn.classList.add('is-copied');
            setTimeout(function () {
              btn.textContent = '复制';
              btn.classList.remove('is-copied');
            }, 1600);
          }).catch(function () {});
        }
      });
      host.appendChild(btn);
    });
  }

  // 5. Build sticky TOC + active rail tracking
  var tocRail = document.getElementById('toc-rail');
  var tocMobile = document.querySelector('#toc-mobile .toc-mobile-list');
  if (postContent && (tocRail || tocMobile)) {
    var headings = Array.prototype.slice.call(postContent.querySelectorAll('h2, h3'));
    if (!headings.length) {
      var aside = document.querySelector('.toc-aside');
      var mob = document.getElementById('toc-mobile');
      if (aside) aside.style.display = 'none';
      if (mob) mob.style.display = 'none';
      return;
    }

    var railLinks = [];
    headings.forEach(function (h, idx) {
      if (!h.id) {
        h.id = 'sec-' + idx;
      }
      var text = h.textContent.trim();
      var isSub = h.tagName === 'H3';

      if (tocRail) {
        var a = document.createElement('a');
        a.href = '#' + h.id;
        a.textContent = text;
        if (isSub) a.className = 'toc-sub';
        tocRail.appendChild(a);
        railLinks.push({ id: h.id, el: a });
      }
      if (tocMobile && !isSub) {
        var m = document.createElement('a');
        m.href = '#' + h.id;
        m.textContent = text;
        m.addEventListener('click', function () {
          var details = document.getElementById('toc-mobile');
          if (details) details.open = false;
        });
        tocMobile.appendChild(m);
      }
    });

    if (railLinks.length && 'IntersectionObserver' in window) {
      var setActive = function (id) {
        railLinks.forEach(function (item) {
          item.el.classList.toggle('is-active', item.id === id);
        });
      };
      setActive(railLinks[0].id);

      var observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              setActive(entry.target.id);
            }
          });
        },
        { rootMargin: '-12% 0px -72% 0px', threshold: 0 }
      );
      headings.forEach(function (h) {
        observer.observe(h);
      });
    }
  }
})();
