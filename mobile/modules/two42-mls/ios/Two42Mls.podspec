Pod::Spec.new do |s|
  s.name           = 'Two42Mls'
  s.version        = '0.1.0'
  s.summary        = 'OpenMLS for the two42 phone app'
  s.description    = 'Encrypts and decrypts messages with OpenMLS, through a Rust library built ahead of time.'
  s.license        = 'MIT'
  s.author         = 'two42'
  s.homepage       = 'https://github.com/cwaits6/two42'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/cwaits6/two42.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Only src/, so the Rust library's header in Frameworks/ is never compiled
  # as a source of this pod.
  s.source_files = 'src/**/*.{h,m,swift}'
  s.vendored_frameworks = 'Frameworks/Two42MlsCore.xcframework'
  # SQLCipher, inside the Rust library, draws its random bytes from Security.
  s.frameworks = 'Security', 'CoreFoundation'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
