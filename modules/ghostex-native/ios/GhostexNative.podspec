Pod::Spec.new do |s|
  s.name           = 'GhostexNative'
  s.version        = '1.0.0'
  s.summary        = 'Ghostex native terminal (libghostty) + SSH transport (libssh2) for iOS'
  s.description    = 'Expo local module hosting the Ghostty terminal surface and the libssh2 SSH client used by the Ghostex mobile app.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.license        = { :type => 'GPL-3.0' }
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
  # exclude_files is applied to EVERY attribute's globs (including
  # vendored_frameworks), so it must only match source-like files here.
  s.exclude_files = ['Vendor/**/*.{h,m,mm,swift,hpp,cpp}']
  # Fonts/…ttf is a git-tracked symlink into ../../../../assets, so iOS and
  # Android ship a byte-identical copy of the same font. It survives CocoaPods'
  # file enumeration because it is a symlinked FILE inside a real directory;
  # CocoaPods does not descend into symlinked DIRECTORIES.
  # Sounds/gxsound_*.caf are the computer's completion sounds (media/sounds, the list in
  # packages/settings-catalog/src/data/completion_sound.rs) as IMA4 CAF: `resources` copies them to the
  # app bundle's top level, the only place a local notification or a push (`aps.sound`) finds a named sound.
  s.resources = ['Fonts/JetBrainsMonoNerdFont-Regular.ttf', 'Sounds/*.caf']

  # -- Vendored native libraries -------------------------------------------
  # GhosttyKit is a proper xcframework (static library + Headers with a
  # module.modulemap exposing `module GhosttyKit`). CocoaPods selects the
  # right slice and links the static library automatically.
  #
  # Tailcatbridge is the gomobile-built tailcat tunnel bridge, also a proper
  # xcframework (static library + Headers/Modules with a `module Tailcatbridge`
  # map), so `import Tailcatbridge` works the same way.
  s.vendored_frameworks = ['Vendor/GhosttyKit.xcframework', 'Vendor/Tailcatbridge.xcframework']

  # libssh2 (+ statically built OpenSSL libssl/libcrypto) ships as plain
  # per-SDK static libs mirroring the VVTerm Xcode project layout:
  #   Vendor/libssh2/{include,module.modulemap}
  #   Vendor/libssh2/{ios,ios-simulator}/lib/{libssh2,libssl,libcrypto}.a
  # The modulemap has `link "ssh2"/"ssl"/"crypto"` directives, so importing
  # the module from Swift emits autolink flags; we only need to make the
  # library search paths visible at the final (app) link step.
  s.preserve_paths = 'Vendor/**/*'

  # Network is NWListener/NWConnection, the loopback side of SSH local port forwarding. GameController tells whether
  # a hardware keyboard is connected (`GCKeyboard`, the pane keyboard follow).
  # AVFoundation, CallKit and UserNotifications are the voice agent, Dictate and Read aloud
  # (GhostexVoice*.swift, GhostexSpeech.swift). MetricKit hands the crash reports the crashes the app's own exception
  # handler cannot catch (GhostexCrashReports.swift).
  s.frameworks = 'Metal', 'QuartzCore', 'UIKit', 'IOSurface', 'Security', 'AudioToolbox', 'Network', 'WebKit', 'GameController',
                 'AVFoundation', 'CallKit', 'UserNotifications', 'MetricKit'
  s.libraries = 'z', 'c++'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # `import GhosttyKit` / `import libssh2` from Swift (Clang modules).
    # GhosttyKit's module map is provided by CocoaPods' own vendored-xcframework
    # handling (XCFrameworkIntermediates) — do NOT add the slice Headers here or
    # the module gets defined twice.
    'SWIFT_INCLUDE_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/Vendor/libssh2"',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/Vendor/libssh2/include"',
    'LIBRARY_SEARCH_PATHS[sdk=iphoneos*]' => '$(inherited) "$(PODS_TARGET_SRCROOT)/Vendor/libssh2/ios/lib"',
    'LIBRARY_SEARCH_PATHS[sdk=iphonesimulator*]' => '$(inherited) "$(PODS_TARGET_SRCROOT)/Vendor/libssh2/ios-simulator/lib"',
  }

  # The pod builds as a static library, so libssh2/libssl/libcrypto are
  # resolved at the app's final link. Expo prebuild puts the Podfile at
  # <app>/ios, so $(PODS_ROOT)/../.. is the mobile/ app root.
  ghostex_native_vendor = '$(PODS_ROOT)/../../modules/ghostex-native/ios/Vendor'
  # NOTE: SDK-conditional xcconfig keys REPLACE the unconditional value for
  # that SDK, so they must carry $(inherited) or they wipe every other pod's
  # library search path at the app link step.
  #
  # GhostexNative's swiftmodule imports libssh2, so with Swift explicit modules
  # (on since React Native 0.88 dropped its Xcode 26 opt-out) the app target
  # must find the libssh2 module map too, or the archive fails with
  # "Unable to resolve module dependency: 'libssh2'".
  s.user_target_xcconfig = {
    'SWIFT_INCLUDE_PATHS' => "$(inherited) \"#{ghostex_native_vendor}/libssh2\"",
    'LIBRARY_SEARCH_PATHS[sdk=iphoneos*]' => "$(inherited) \"#{ghostex_native_vendor}/libssh2/ios/lib\"",
    'LIBRARY_SEARCH_PATHS[sdk=iphonesimulator*]' => "$(inherited) \"#{ghostex_native_vendor}/libssh2/ios-simulator/lib\"",
    'OTHER_LDFLAGS' => '$(inherited) -lssh2 -lssl -lcrypto -lz',
  }
end
