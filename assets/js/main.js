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

  // 6. Click-to-zoom Lightbox (native vector width scaling so SVG stays razor-sharp on iOS/Retina)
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
      '<div class="lightbox-hint">按钮或双指缩放 · 滑动查看细节 · 双击切换 200%</div>';
    document.body.appendChild(lb);

    var lbTitle = lb.querySelector('#lb-title');
    var lbReset = lb.querySelector('#lb-reset');
    var lbStage = lb.querySelector('#lb-stage');
    var lbCanvas = lb.querySelector('#lb-canvas');
    var lbClose = lb.querySelector('#lb-close');

    var scale = 1;
    var baseWidth = 600;
    var aspectRatio = 0.5;
    var activeMedia = null;
    var lastTrigger = null;
    var mouseDragging = false;
    var dragStartX = 0;
    var dragStartY = 0;
    var dragScrollLeft = 0;
    var dragScrollTop = 0;
    var pinchStartDist = 0;
    var pinchStartScale = 1;

    function clampScale(s) {
      return Math.min(4, Math.max(0.5, Math.round(s * 100) / 100));
    }

    function applySize(nextScale, preserveCenter) {
      if (!activeMedia) return;
      var prevScale = scale;
      scale = clampScale(nextScale);

      var cx = lbStage.scrollLeft + lbStage.clientWidth / 2;
      var cy = lbStage.scrollTop + lbStage.clientHeight / 2;

      var w = Math.round(baseWidth * scale);
      activeMedia.style.width = w + 'px';
      if (activeMedia.tagName.toLowerCase() === 'svg') {
        activeMedia.style.height = Math.round(w * aspectRatio) + 'px';
      } else {
        activeMedia.style.height = 'auto';
      }
      lbReset.textContent = Math.round(scale * 100) + '%';

      if (preserveCenter && prevScale > 0) {
        var ratio = scale / prevScale;
        lbStage.scrollLeft = Math.max(0, cx * ratio - lbStage.clientWidth / 2);
        lbStage.scrollTop = Math.max(0, cy * ratio - lbStage.clientHeight / 2);
      } else if (scale <= 1) {
        lbStage.scrollLeft = 0;
        lbStage.scrollTop = 0;
      }
    }

    function computeFitWidth(natW, natH) {
      var availW = Math.max(240, lbStage.clientWidth - 72);
      var availH = Math.max(200, lbStage.clientHeight - 72);
      var ratio = natH / natW;
      var maxByH = availH / ratio;
      return Math.min(availW, maxByH, 1080);
    }

    function openLightbox(node, label, triggerEl) {
      lastTrigger = triggerEl || document.activeElement;
      lbCanvas.innerHTML = '';
      lbTitle.textContent = label || '图片预览';
      activeMedia = null;

      lb.classList.add('is-open');
      document.documentElement.style.overflow = 'hidden';

      if (node.tagName && node.tagName.toLowerCase() === 'svg') {
        var clone = node.cloneNode(true);
        clone.removeAttribute('style');
        clone.removeAttribute('width');
        clone.removeAttribute('height');
        clone.style.cursor = 'inherit';

        var vb = (clone.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
        var natW = (vb.length === 4 && vb[2] > 0) ? vb[2] : (node.getBoundingClientRect().width || 860);
        var natH = (vb.length === 4 && vb[3] > 0) ? vb[3] : (node.getBoundingClientRect().height || 460);
        if (vb.length !== 4 || !(vb[2] > 0)) {
          clone.setAttribute('viewBox', '0 0 ' + natW + ' ' + natH);
        }
        aspectRatio = natH / natW;
        baseWidth = computeFitWidth(natW, natH);
        activeMedia = clone;
        lbCanvas.appendChild(clone);
        scale = 1;
        applySize(1, false);
      } else if (node.tagName && node.tagName.toLowerCase() === 'img') {
        var img = document.createElement('img');
        img.src = node.currentSrc || node.src;
        img.alt = node.alt || '';
        img.draggable = false;
        var imgW = node.naturalWidth || node.getBoundingClientRect().width || 800;
        var imgH = node.naturalHeight || node.getBoundingClientRect().height || 500;
        aspectRatio = imgH / imgW;
        baseWidth = computeFitWidth(imgW, imgH);
        activeMedia = img;
        lbCanvas.appendChild(img);
        scale = 1;
        applySize(1, false);
      } else {
        closeLightbox();
        return;
      }

      lbClose.focus();
    }

    function closeLightbox() {
      if (!lb.classList.contains('is-open')) return;
      lb.classList.remove('is-open');
      document.documentElement.style.overflow = '';
      lbCanvas.innerHTML = '';
      activeMedia = null;
      if (lastTrigger && typeof lastTrigger.focus === 'function') {
        lastTrigger.focus();
      }
    }

    lb.querySelector('#lb-in').addEventListener('click', function () {
      applySize(scale + 0.35, true);
    });

    lb.querySelector('#lb-out').addEventListener('click', function () {
      applySize(scale - 0.35, true);
    });

    lbReset.addEventListener('click', function () {
      applySize(1, false);
    });

    lbClose.addEventListener('click', closeLightbox);

    lbStage.addEventListener('click', function (e) {
      if (e.target === lbStage) {
        closeLightbox();
      }
    });

    lbStage.addEventListener('dblclick', function (e) {
      if (e.target === lbStage) return;
      applySize(scale > 1.15 ? 1 : 2, true);
    });

    lbStage.addEventListener('wheel', function (e) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      var delta = e.deltaY < 0 ? 0.2 : -0.2;
      applySize(scale + delta, true);
    }, { passive: false });

    // Desktop mouse drag-to-scroll
    lbStage.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || e.target === lbStage) return;
      mouseDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragScrollLeft = lbStage.scrollLeft;
      dragScrollTop = lbStage.scrollTop;
      lbStage.classList.add('is-dragging');
    });

    window.addEventListener('mousemove', function (e) {
      if (!mouseDragging) return;
      lbStage.scrollLeft = dragScrollLeft - (e.clientX - dragStartX);
      lbStage.scrollTop = dragScrollTop - (e.clientY - dragStartY);
    });

    window.addEventListener('mouseup', function () {
      if (!mouseDragging) return;
      mouseDragging = false;
      lbStage.classList.remove('is-dragging');
    });

    // Touch two-finger pinch zoom (one-finger scrolls natively with iOS momentum!)
    lbStage.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) {
        var t0 = e.touches[0];
        var t1 = e.touches[1];
        pinchStartDist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY) || 1;
        pinchStartScale = scale;
      }
    }, { passive: true });

    lbStage.addEventListener('touchmove', function (e) {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        var t0 = e.touches[0];
        var t1 = e.touches[1];
        var dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        applySize(pinchStartScale * (dist / pinchStartDist), true);
      }
    }, { passive: false });

    lbStage.addEventListener('touchend', function (e) {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
    });

    document.addEventListener('keydown', function (e) {
      if (!lb.classList.contains('is-open')) return;
      if (e.key === 'Escape') {
        closeLightbox();
      } else if (e.key === '+' || e.key === '=') {
        applySize(scale + 0.35, true);
      } else if (e.key === '-') {
        applySize(scale - 0.35, true);
      } else if (e.key === '0') {
        applySize(1, false);
      }
    });

    // Bind SVG diagrams inside <figure class="diagram"> (click SVG directly, no extra button)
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
