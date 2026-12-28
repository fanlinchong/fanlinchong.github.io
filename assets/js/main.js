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
    } else {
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
  }

  // 6. Click-to-zoom Lightbox for SVG diagrams, Mermaid charts, and images
  if (postContent) {
    var lb = document.createElement('div');
    lb.className = 'lightbox';
    lb.id = 'media-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.setAttribute('aria-label', '图片缩放预览');
    lb.innerHTML =
      '<div class="lightbox-bar">' +
        '<p class="lightbox-title" id="lb-title"></p>' +
        '<div class="lightbox-controls">' +
          '<button type="button" class="lightbox-btn" id="lb-out" aria-label="缩小">−</button>' +
          '<button type="button" class="lightbox-btn" id="lb-reset" aria-label="重置缩放">100%</button>' +
          '<button type="button" class="lightbox-btn" id="lb-in" aria-label="放大">+</button>' +
          '<button type="button" class="lightbox-btn" id="lb-close" aria-label="关闭预览">×</button>' +
        '</div>' +
      '</div>' +
      '<div class="lightbox-stage" id="lb-stage">' +
        '<div class="lightbox-canvas" id="lb-canvas"></div>' +
      '</div>' +
      '<div class="lightbox-hint">滚轮或按钮缩放 · 拖拽移动 · 双击切换 180% · 按 Esc 关闭</div>';
    document.body.appendChild(lb);

    var lbTitle = lb.querySelector('#lb-title');
    var lbReset = lb.querySelector('#lb-reset');
    var lbStage = lb.querySelector('#lb-stage');
    var lbCanvas = lb.querySelector('#lb-canvas');
    var lbClose = lb.querySelector('#lb-close');

    var scale = 1;
    var tx = 0;
    var ty = 0;
    var dragging = false;
    var startX = 0;
    var startY = 0;
    var lastTrigger = null;
    var activePointers = new Map();
    var pinchStartDist = 0;
    var pinchStartScale = 1;

    function clampScale(s) {
      return Math.min(3.5, Math.max(0.5, Math.round(s * 100) / 100));
    }

    function renderTransform() {
      lbCanvas.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + scale + ')';
      lbReset.textContent = Math.round(scale * 100) + '%';
    }

    function resetView() {
      scale = 1;
      tx = 0;
      ty = 0;
      renderTransform();
    }

    function openLightbox(node, label, triggerEl) {
      lastTrigger = triggerEl || document.activeElement;
      lbCanvas.innerHTML = '';
      lbTitle.textContent = label || '图片预览';

      if (node.tagName && node.tagName.toLowerCase() === 'svg') {
        var clone = node.cloneNode(true);
        clone.removeAttribute('style');
        clone.style.cursor = 'inherit';
        lbCanvas.appendChild(clone);
      } else if (node.tagName && node.tagName.toLowerCase() === 'img') {
        var img = document.createElement('img');
        img.src = node.currentSrc || node.src;
        img.alt = node.alt || '';
        img.draggable = false;
        lbCanvas.appendChild(img);
      } else {
        return;
      }

      resetView();
      lb.classList.add('is-open');
      document.documentElement.style.overflow = 'hidden';
      lbClose.focus();
    }

    function closeLightbox() {
      if (!lb.classList.contains('is-open')) return;
      lb.classList.remove('is-open');
      document.documentElement.style.overflow = '';
      lbCanvas.innerHTML = '';
      if (lastTrigger && typeof lastTrigger.focus === 'function') {
        lastTrigger.focus();
      }
    }

    lb.querySelector('#lb-in').addEventListener('click', function () {
      scale = clampScale(scale + 0.25);
      renderTransform();
    });

    lb.querySelector('#lb-out').addEventListener('click', function () {
      scale = clampScale(scale - 0.25);
      if (scale <= 1) { tx = 0; ty = 0; }
      renderTransform();
    });

    lbReset.addEventListener('click', resetView);
    lbClose.addEventListener('click', closeLightbox);

    lbStage.addEventListener('click', function (e) {
      if (e.target === lbStage) {
        closeLightbox();
      }
    });

    lbStage.addEventListener('dblclick', function (e) {
      if (e.target === lbStage) return;
      if (scale > 1.1) {
        resetView();
      } else {
        scale = 1.8;
        renderTransform();
      }
    });

    lbStage.addEventListener('wheel', function (e) {
      e.preventDefault();
      var delta = e.deltaY < 0 ? 0.15 : -0.15;
      scale = clampScale(scale + delta);
      if (scale <= 1) { tx = 0; ty = 0; }
      renderTransform();
    }, { passive: false });

    lbStage.addEventListener('pointerdown', function (e) {
      if (e.target === lbStage) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lbStage.setPointerCapture(e.pointerId);

      if (activePointers.size === 2) {
        dragging = false;
        var pts = Array.from(activePointers.values());
        pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        pinchStartScale = scale;
      } else if (activePointers.size === 1) {
        dragging = true;
        startX = e.clientX - tx;
        startY = e.clientY - ty;
        lbStage.classList.add('is-dragging');
      }
    });

    lbStage.addEventListener('pointermove', function (e) {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        var pts = Array.from(activePointers.values());
        var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        scale = clampScale(pinchStartScale * (dist / pinchStartDist));
        renderTransform();
      } else if (dragging) {
        tx = e.clientX - startX;
        ty = e.clientY - startY;
        renderTransform();
      }
    });

    function endPointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        pinchStartDist = 0;
      }
      if (activePointers.size === 0) {
        dragging = false;
        lbStage.classList.remove('is-dragging');
      }
    }

    lbStage.addEventListener('pointerup', endPointer);
    lbStage.addEventListener('pointercancel', endPointer);

    document.addEventListener('keydown', function (e) {
      if (!lb.classList.contains('is-open')) return;
      if (e.key === 'Escape') {
        closeLightbox();
      } else if (e.key === '+' || e.key === '=') {
        scale = clampScale(scale + 0.25);
        renderTransform();
      } else if (e.key === '-') {
        scale = clampScale(scale - 0.25);
        if (scale <= 1) { tx = 0; ty = 0; }
        renderTransform();
      } else if (e.key === '0') {
        resetView();
      }
    });

    // Bind SVG diagrams inside <figure class="diagram">
    postContent.querySelectorAll('figure.diagram').forEach(function (fig) {
      var svg = fig.querySelector('svg');
      if (!svg) return;
      var label = svg.getAttribute('aria-label') || (fig.querySelector('figcaption') && fig.querySelector('figcaption').textContent.trim()) || '架构示意图';
      svg.setAttribute('tabindex', '0');
      svg.setAttribute('title', '点击放大查看');
      svg.addEventListener('click', function () {
        openLightbox(svg, label, svg);
      });
      svg.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openLightbox(svg, label, svg);
        }
      });

      var zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'diagram-zoom-btn';
      zoomBtn.textContent = '放大查看';
      zoomBtn.setAttribute('aria-label', '放大查看：' + label);
      zoomBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openLightbox(svg, label, zoomBtn);
      });

      var caption = fig.querySelector('figcaption');
      var footer = document.createElement('div');
      footer.className = 'diagram-footer';
      if (caption) {
        fig.insertBefore(footer, caption);
        footer.appendChild(caption);
      } else {
        fig.appendChild(footer);
      }
      footer.appendChild(zoomBtn);
    });

    // Bind regular images
    postContent.querySelectorAll('img').forEach(function (img) {
      img.classList.add('is-zoomable');
      img.setAttribute('title', '点击放大查看');
      img.addEventListener('click', function () {
        openLightbox(img, img.alt || '图片预览', img);
      });
    });

    // Bind Mermaid SVGs (delegated because Mermaid renders asynchronously)
    postContent.addEventListener('click', function (e) {
      var mermaidSvg = e.target.closest && e.target.closest('.mermaid svg');
      if (mermaidSvg) {
        openLightbox(mermaidSvg, '流程图预览', mermaidSvg);
      }
    });
  }
})();
