# Third-party software

The MIT license in this repository covers the original X-Pulse source code. Dependencies, external services, and content retrieved from X retain their own licenses and terms.

Dependency versions are recorded in `pnpm-lock.yaml`. Their copyright notices and license files remain in the installed packages. Preserve those notices when distributing builds or container images.

In particular:

- `sharp` uses Apache-2.0; some platform packages include libvips under LGPL-3.0-or-later. See [sharp's license information](https://sharp.pixelplumbing.com/install/#licensing) and the license files included with the selected platform package.
- `twitter-text` includes Apache-2.0 license files. See the [upstream license](https://github.com/twitter/twitter-text/blob/master/LICENSE).
- Other dependencies include software under MIT, Apache-2.0, BSD, ISC, MPL-2.0, EPL-2.0 and other licenses. Consult the packages included in the build you distribute.

X-Pulse does not grant rights to third-party posts, avatars, images, videos, trademarks, or API services. Configure your own service credentials and check the provider's terms before connecting a live account.
